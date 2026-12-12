/**
 * The browser suite's app servers may not reach the internet. Loaded into
 * each one before anything else (`--import`, in NODE_OPTIONS from
 * e2e/server-env.ts), this refuses every request to a host that is not this
 * machine and writes it down; e2e/outbound-teardown.ts fails the run when
 * anything was written.
 *
 * Without it a vendor call nobody pointed at a stand-in goes out for real:
 * it is refused at the vendor's end, with the suite's fake credentials,
 * but it has left the machine, a test key with it, and the page under test
 * shows whatever an outage would. A vendor the app calls gets a base-URL
 * variable instead (ATLASSIAN_API_BASE_URL, MICROSOFT_GRAPH_BASE_URL, …),
 * pointed at e2e/sandbox-stub.mjs, which answers what the suite asks.
 *
 * It wraps the two ways Node code makes a request: the global `fetch`
 * (Next's own patch wraps this one, so the app's fetches pass through it)
 * and `http`/`https`'s `request` and `get`. A refused fetch rejects, and a
 * refused `request` throws, as Node does for a URL it cannot take: either
 * way nothing is looked up or sent. What it does not see: a raw `net` or
 * `tls` socket (Postgres's, on loopback), a client that bundles its own
 * HTTP stack (undici imported as a package), the toolchain's own fetches
 * made outside Node (Turbopack's), the stubs, and the browser's requests,
 * which specs answer with `page.route` or send to the app.
 */

/* global process, URL, Request */

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';

/** Where refused requests are written down, one a line; read by e2e/outbound-teardown.ts. */
const LOG = path.join(import.meta.dirname, '..', 'test-results', 'outbound-requests.log');

/** This machine: the stubs, the delegate and the servers themselves. */
function isLoopback(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::ffff:127.0.0.1' ||
    /^127\.\d+\.\d+\.\d+$/.test(host)
  );
}

/**
 * `next dev`'s own checks — is this Next current, has it an advisory, its
 * telemetry — refused like any other request but not written down: they
 * are the toolchain's, not a vendor the app calls, and Next carries on
 * without an answer.
 */
const TOOLCHAIN = new Set(['registry.npmjs.org', 'telemetry.nextjs.org']);

/** The error a refused request fails with, once it is written down. */
function refuse(method, url) {
  const where = `${url.protocol}//${url.host}${url.pathname}${url.search}`;
  if (!TOOLCHAIN.has(url.hostname.toLowerCase())) {
    try {
      fs.mkdirSync(path.dirname(LOG), { recursive: true });
      fs.appendFileSync(LOG, `${method.toUpperCase()} ${where} (pid ${process.pid})\n`);
    } catch {
      // Not written down: the request is still refused, and says so below.
    }
  }
  return new Error(
    `e2e/outbound-guard.mjs refused ${method.toUpperCase()} ${where}: the suite's app servers ` +
      'may not reach the internet. Point the vendor at e2e/sandbox-stub.mjs with a base-URL ' +
      'variable in e2e/server-env.ts.'
  );
}

const realFetch = globalThis.fetch;
globalThis.fetch = function guardedFetch(input, init) {
  let url = null;
  try {
    url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  } catch {
    // Not an absolute URL: fetch itself says what is wrong with it.
  }
  // Only the network is guarded: a `data:` or `blob:` URL (a bundled
  // WebAssembly module, say) reads nothing off the machine.
  if (url && /^https?:$/.test(url.protocol) && !isLoopback(url.hostname)) {
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    return Promise.reject(refuse(method, url));
  }
  return realFetch.call(this, input, init);
};

/**
 * Where an `http.request(url[, options][, callback])` or
 * `http.request(options[, callback])` goes, or null for a Unix socket.
 */
function targetOf(args, protocol) {
  const [first, second] = args;
  const options =
    typeof first === 'object' && first !== null && !(first instanceof URL)
      ? first
      : typeof second === 'object' && second !== null
        ? second
        : {};
  if (options.socketPath) return null;
  const url =
    typeof first === 'string' || first instanceof URL
      ? new URL(first)
      : new URL(`${protocol}//localhost${options.path ?? '/'}`);
  const host = options.hostname ?? options.host;
  if (typeof host === 'string' && host) url.hostname = host;
  return { url, method: options.method ?? 'GET' };
}

for (const [module, protocol] of [
  [http, 'http:'],
  [https, 'https:'],
]) {
  for (const name of ['request', 'get']) {
    const real = module[name];
    module[name] = function guardedRequest(...args) {
      const target = targetOf(args, protocol);
      if (target && !isLoopback(target.url.hostname)) throw refuse(target.method, target.url);
      return real.apply(this, args);
    };
  }
}
// `import { request } from 'node:http'` reads the wrapped ones too.
syncBuiltinESMExports();
