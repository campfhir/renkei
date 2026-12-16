/**
 * security: this is the SSRF boundary for the browser, in the same spirit
 * as the guard `sandbox_download_url` runs its one URL through, but sitting
 * where a browser's traffic actually is. A page loads dozens of
 * sub-resources, follows redirects, opens websockets, and none of that
 * passes back through a tool argument we could inspect. So Chromium is
 * launched with no direct network access of its own: every connection is a
 * CONNECT (or a plain-http request) to this loopback listener, which
 * resolves the host itself, refuses the localhost family and every
 * private/reserved range (`assertSafeHostname` / `isBlockedIP`, the shared
 * egress guard), and then dials the very address it verified. A
 * resolve-then-fetch check cannot promise that last step: here there is no
 * second lookup for DNS rebinding to swap the answer on.
 *
 * why: deliberately tiny, with no caching, auth or keep-alive cleverness,
 * because it listens on 127.0.0.1 inside the sandbox container and only
 * the worker's own browser process is ever pointed at it. TLS is
 * untouched: the browser does its own handshake through the tunnel, so
 * certificate validation stays exactly where Chromium keeps it.
 */

import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import net, { type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { BlockedUrlError, resolvePublicAddress } from '@renkei/connector-sandbox';
import { logger } from './logger';

/**
 * why: the proxy dials through the shared guard's own resolver, so the
 * browser, `sandbox_download_url` and the web app's guarded fetch all
 * refuse (and pin) exactly alike. Re-exported for the tests that drive it.
 */
export { resolvePublicAddress };

export interface EgressProxy {
  port: number;
  close(): Promise<void>;
}

/** invariant: answers the one public address the proxy will dial, or throws BlockedUrlError. */
export type AddressResolver = (hostname: string) => Promise<string>;

export interface EgressProxyDeps {
  /** why: a test seam. The default resolver does a real DNS lookup and applies the guard. */
  resolve?: AddressResolver;
}

const CONNECT_TIMEOUT_MS = 15_000;
const IDLE_TIMEOUT_MS = 120_000;

/** security: the browser may reach only the web ports and the unprivileged range. */
function portAllowed(port: number): boolean {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return false;
  return port === 80 || port === 443 || port >= 1024;
}

/** invariant: a bracketed IPv6 host is kept intact. */
function splitHostPort(target: string, defaultPort: number): { host: string; port: number } | null {
  const match = /^(\[[^\]]+\]|[^:]+)(?::(\d{1,5}))?$/.exec(target.trim());
  if (!match) return null;
  const port = match[2] ? Number(match[2]) : defaultPort;
  return { host: match[1], port };
}

function refuse(socket: Duplex, status: number, reason: string): void {
  if (socket.writable) {
    socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`);
  } else {
    socket.destroy();
  }
}

export function startEgressProxy(deps: EgressProxyDeps = {}): Promise<EgressProxy> {
  const resolve = deps.resolve ?? resolvePublicAddress;

  async function verifiedTarget(
    host: string,
    port: number
  ): Promise<{ ok: true; address: string } | { ok: false; reason: string }> {
    if (!portAllowed(port)) return { ok: false, reason: 'port not allowed' };
    try {
      return { ok: true, address: await resolve(host) };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof BlockedUrlError ? error.message : 'host refused',
      };
    }
  }

  // security: an https origin is tunnelled only after its target is verified.
  //
  // invariant: `head` is any bytes the client already sent past the CONNECT
  // line (a TLS ClientHello, typically); they belong upstream.
  function onConnect(request: IncomingMessage, clientSocket: Socket, head: Buffer): void {
    const target = splitHostPort(request.url ?? '', 443);
    if (!target) return refuse(clientSocket, 400, 'Bad Request');
    void verifiedTarget(target.host, target.port).then((verdict) => {
      if (!verdict.ok) {
        logger.info(
          'the browser proxy refused a CONNECT to {host}:{port} ({reason}); the page gets a 403',
          {
            component: 'worker-sandbox/browser-proxy',
            host: target.host,
            port: target.port,
            reason: verdict.reason,
          }
        );
        return refuse(clientSocket, 403, 'Forbidden');
      }
      const upstream = net.connect({ host: verdict.address, port: target.port });
      upstream.setTimeout(CONNECT_TIMEOUT_MS, () => upstream.destroy(new Error('connect timeout')));
      upstream.once('connect', () => {
        upstream.setTimeout(IDLE_TIMEOUT_MS, () => upstream.destroy());
        clientSocket.setTimeout(IDLE_TIMEOUT_MS, () => clientSocket.destroy());
        clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length > 0) upstream.write(head);
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);
      });
      // why: `on`, not `once`. A socket can error more than once while being
      // torn down, and a second error with no listener would throw out of
      // the event loop and take the worker with it.
      upstream.on('error', () => {
        refuse(clientSocket, 502, 'Bad Gateway');
      });
      clientSocket.on('error', () => upstream.destroy());
      clientSocket.once('close', () => upstream.destroy());
      upstream.once('close', () => clientSocket.destroy());
    });
  }

  // vendor: for plain http:// the browser sends the absolute URL.
  //
  // security: it is forwarded to the verified address, with the original
  // Host header.
  function onRequest(request: IncomingMessage, response: ServerResponse): void {
    let url: URL;
    try {
      url = new URL(request.url ?? '');
    } catch {
      response.writeHead(400, { connection: 'close' }).end();
      return;
    }
    if (url.protocol !== 'http:') {
      response.writeHead(403, { connection: 'close' }).end();
      return;
    }
    const port = url.port ? Number(url.port) : 80;
    void verifiedTarget(url.hostname, port).then((verdict) => {
      if (!verdict.ok) {
        logger.info(
          'the browser proxy refused a request to {host}:{port} ({reason}); the page gets a 403',
          {
            component: 'worker-sandbox/browser-proxy',
            host: url.hostname,
            port,
            reason: verdict.reason,
          }
        );
        response.writeHead(403, { connection: 'close' }).end();
        return;
      }
      const headers: Record<string, string | string[]> = {};
      for (const [name, value] of Object.entries(request.headers)) {
        if (value === undefined) continue;
        if (name === 'proxy-connection' || name === 'proxy-authorization') continue;
        headers[name] = value;
      }
      headers.host = url.host;
      const upstream = httpRequest(
        {
          host: verdict.address,
          port,
          method: request.method,
          path: `${url.pathname}${url.search}`,
          headers,
          setHost: false,
          timeout: CONNECT_TIMEOUT_MS,
        },
        (upstreamResponse) => {
          try {
            response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
          } catch {
            // vendor: Node refuses to re-emit some headers. Answer 502 rather than
            // throw inside a callback, which would be an uncaught exception.
            upstreamResponse.destroy();
            if (!response.headersSent) response.writeHead(502, { connection: 'close' });
            response.end();
            return;
          }
          upstreamResponse.on('error', () => response.destroy());
          upstreamResponse.pipe(response);
        }
      );
      upstream.once('timeout', () => upstream.destroy(new Error('upstream timeout')));
      upstream.on('error', () => {
        if (!response.headersSent) response.writeHead(502, { connection: 'close' });
        response.end();
      });
      response.on('error', () => upstream.destroy());
      response.once('close', () => upstream.destroy());
      request.on('error', () => upstream.destroy());
      request.pipe(upstream);
    });
  }

  const server: Server = createServer(onRequest);
  server.on('connect', onConnect);
  server.on('clientError', (_error, socket) => refuse(socket, 400, 'Bad Request'));

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('egress proxy did not bind a TCP port'));
        return;
      }
      resolvePromise({
        port: address.port,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}
