import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isRecord } from '@renkei/guards';

/**
 * why: extracted once this file had stayed identical, function for
 * function, across worker-mirth, worker-onbase, worker-admanager and
 * worker-fileshares. A connector's own
 * `WorkerErrorType`/`statusForError`/`sendError` stay local, since the
 * error vocabulary differs per connector.
 */

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  });
  response.end(payload);
}

export function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * invariant: a worker that tells its callers apart (the delegate: web,
 * worker, agents) hands these in; one that does not keeps passing plain
 * strings, which carry the name `default`.
 */
export interface NamedApiKey {
  name: string;
  key: string;
}

export const DEFAULT_CALLER = 'default';

function namedKeyOf(entry: string | NamedApiKey): NamedApiKey {
  return typeof entry === 'string' ? { name: DEFAULT_CALLER, key: entry } : entry;
}

export function bearerToken(header: string | undefined): Buffer | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (trimmed.length < 8 || trimmed.slice(0, 7).toLowerCase() !== 'bearer ') return null;
  const token = trimmed.slice(7).trim();
  return token ? Buffer.from(token) : null;
}

/**
 * security: the presented key is compared in constant time against every
 * configured one. The name tells a worker who is calling; the key itself
 * never travels further than this check.
 */
export function matchApiKey(
  request: IncomingMessage,
  keys: readonly (string | NamedApiKey)[]
): NamedApiKey | null {
  if (keys.length === 0) return null;
  const presented = bearerToken(request.headers.authorization);
  if (presented === null) return null;
  let matched: NamedApiKey | null = null;
  for (const entry of keys) {
    const named = namedKeyOf(entry);
    const configured = Buffer.from(named.key);
    // security: length is not secret (it leaks via the comparison anyway); the contents are.
    if (presented.length === configured.length && timingSafeEqual(presented, configured)) {
      matched ??= named;
    }
  }
  return matched;
}

export function authorized(
  request: IncomingMessage,
  keys: readonly (string | NamedApiKey)[]
): boolean {
  return matchApiKey(request, keys) !== null;
}

/**
 * invariant: `${prefix}_API_KEYS` is `name=key,name=key` (one key per
 * calling process); `${prefix}_API_KEY` is comma-separated keys that all
 * carry `defaultName`. A name may appear more than once (rotation overlap).
 *
 * why: the one-shared-key form is what every worker started with, kept so
 * an existing deployment keeps working.
 *
 * security: malformed entries are dropped, never widened.
 */
export function parseNamedApiKeys(
  env: NodeJS.ProcessEnv,
  prefix: string,
  defaultName = DEFAULT_CALLER
): NamedApiKey[] {
  const out: NamedApiKey[] = [];
  for (const entry of (env[`${prefix}_API_KEYS`] ?? '').split(',')) {
    const equals = entry.indexOf('=');
    if (equals <= 0) continue;
    const name = entry.slice(0, equals).trim();
    const key = entry.slice(equals + 1).trim();
    if (/^[a-z][a-z0-9_-]{0,31}$/.test(name) && key) out.push({ name, key });
  }
  for (const key of (env[`${prefix}_API_KEY`] ?? '').split(',')) {
    if (key.trim()) out.push({ name: defaultName, key: key.trim() });
  }
  return out;
}

/** invariant: null means the cap of `cap` bytes was exceeded. */
export function readBody(request: IncomingMessage, cap: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    request.on('data', (chunk: Buffer) => {
      received += chunk.byteLength;
      if (received > cap) {
        request.removeAllListeners('data');
        request.removeAllListeners('end');
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

/**
 * invariant: a connector's own `WorkerErrorType` is a superset that adds
 * its domain-specific ones (`bad_credentials`, `no_instance`,
 * `session_expired`, …).
 */
export type GenericWorkerError =
  | 'bad_request'
  | 'unauthorized'
  /** invariant: the key is good, but the caller it names may not run this op. */
  | 'forbidden'
  | 'too_large'
  | 'unknown_operation'
  | 'method_not_allowed'
  | 'internal';

export interface CallContext {
  caller: string;
}

export type RawHandler = (
  request: IncomingMessage,
  response: ServerResponse,
  context: CallContext
) => Promise<void>;

export type JsonRpcHandler = (
  body: Record<string, unknown>,
  response: ServerResponse,
  context: CallContext
) => Promise<void>;

export interface CreateJsonRpcServerOptions {
  apiKeys: readonly (string | NamedApiKey)[];
  /**
   * security: checked after the bearer check and before anything is read or
   * dispatched (the raw handlers and the fallback included). Absent, every
   * key runs every op.
   */
  allowOp?: (caller: string, op: string) => boolean;
  /** invariant: told of every refusal `allowOp` made, for the worker's own access record. */
  onForbidden?: (caller: string, op: string) => void;
  /**
   * why: a parameter rather than a shared constant, since Mirth's bulk
   * channel import needs far more room than a typical op.
   */
  maxBodyBytes: number;
  /** invariant: keyed by the `/v1/<op>` pathname segment. */
  handlers: Record<string, JsonRpcHandler>;
  /**
   * invariant: ops whose body is not JSON (a streamed upload, a proxied
   * request), keyed the same way, dispatched after the bearer check and
   * before any body is read. The handler owns the request and the response.
   */
  rawHandlers?: Record<string, RawHandler>;
  /**
   * invariant: called for an op neither map names, before
   * `unknown_operation`, for a family of ops under one prefix (the
   * delegate's `forward/<connector>/…`). The handler owns the request from
   * here; it answers `unknown_operation` itself when the op is not one of
   * its own.
   */
  fallback?: (
    op: string,
    request: IncomingMessage,
    response: ServerResponse,
    context: CallContext
  ) => Promise<void>;
  /**
   * security: paths served before the bearer check, any method, for a route
   * that carries its own credential in the path (the delegate's git proxy,
   * whose tickets are single-grant and short-lived). The handler owns the
   * whole request; nothing else on the server is reachable this way.
   */
  openPrefixes?: readonly { prefix: string; handler: RawHandler }[];
  /**
   * invariant: the connector's own sendError, typed to its own (wider)
   * WorkerErrorType. That is always assignable here, since it handles every
   * generic tag this function passes plus its own domain-specific ones.
   */
  sendError: (response: ServerResponse, type: GenericWorkerError, message?: string) => void;
  /**
   * invariant: called (for logging) when a handler throws or rejects.
   * Whatever it does, the response is still answered: 'internal' if nothing
   * was sent yet, otherwise just ended.
   */
  onUnhandledError: (error: unknown) => void;
}

export function createJsonRpcServer(options: CreateJsonRpcServerOptions): Server {
  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://worker.internal');

    if (request.method === 'GET' && url.pathname === '/health') {
      return sendJson(response, 200, { ok: true });
    }
    const open = options.openPrefixes?.find((entry) => url.pathname.startsWith(entry.prefix));
    if (open) return open.handler(request, response, { caller: 'open' });
    const matched = matchApiKey(request, options.apiKeys);
    if (!matched) {
      return options.sendError(response, 'unauthorized');
    }
    const context: CallContext = { caller: matched.name };
    if (request.method !== 'POST') {
      return options.sendError(response, 'method_not_allowed');
    }

    const op = url.pathname.startsWith('/v1/') ? url.pathname.slice('/v1/'.length) : '';
    if (options.allowOp && !options.allowOp(context.caller, op)) {
      options.onForbidden?.(context.caller, op);
      return options.sendError(response, 'forbidden', `${context.caller} may not call ${op}`);
    }
    const rawHandler = options.rawHandlers?.[op];
    if (rawHandler) return rawHandler(request, response, context);
    const handler = options.handlers[op];
    if (!handler) {
      if (options.fallback) return options.fallback(op, request, response, context);
      return options.sendError(response, 'unknown_operation');
    }
    const raw = await readBody(request, options.maxBodyBytes);
    if (raw === null) {
      return options.sendError(response, 'too_large');
    }
    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8') || '{}');
    } catch {
      return options.sendError(response, 'bad_request');
    }
    if (!isRecord(body)) {
      return options.sendError(response, 'bad_request');
    }
    await handler(body, response, context);
  }

  const server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      options.onUnhandledError(error);
      if (!response.headersSent) {
        options.sendError(response, 'internal');
      } else {
        response.end();
      }
    });
  });
  // why: idle keep-alive sockets are closed by the caller, never by this
  // server. Node's default closes one after five seconds, and a caller
  // (undici, behind every process's fetch) that picks the socket up in
  // that same instant gets its request back as a reset ("other side
  // closed") with nothing having reached a handler: the web app's pages
  // read it as the delegate, or the sandbox, being unreachable.
  //
  // vendor: undici honours the Keep-Alive hint this sets and gives a socket
  // up a second before it, so the race is gone rather than merely rarer.
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  // vendor: must stay above keepAliveTimeout, or Node ends idle connections
  // with a 408 before the keep-alive window has passed.
  server.headersTimeout = KEEP_ALIVE_TIMEOUT_MS + 1_000;
  return server;
}

/** invariant: how long this server keeps an idle connection, outlasting any caller's own keep-alive. */
export const KEEP_ALIVE_TIMEOUT_MS = 65_000;
