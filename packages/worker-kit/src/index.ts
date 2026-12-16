/**
 * why: extracted after log-encryption.ts, logger.ts, http.ts and
 * bootstrap.ts proved identical, copy for copy, across four independent
 * egress workers (worker-mirth, worker-onbase, worker-admanager,
 * worker-fileshares): the bearer-authenticated on-prem dialers the web
 * app's SSRF guard forces every private-network connector through
 * (docs/*-connector-design.md, "the dedicated worker process").
 *
 * invariant: a connector's `WorkerErrorType` and `statusForError` (the
 * error vocabulary differs per connector), its `handlers` map and the
 * process itself stay in each worker's own files. This is a shared package,
 * not a shared runtime: each connector still ships as its own container, on
 * its own image, so a bug or an outage in one never reaches another, and a
 * customer's firewall grant can stay scoped to the one integration it was
 * given for.
 *
 * why: `createWorkerLogger` (and `log-encryption.ts` underneath it) is not
 * re-exported from here; import it from `@renkei/worker-kit/logger`. It
 * reaches `@campfhir/bored-logs`'s Postgres adapter, which reaches ESM-only
 * kysely helpers ts-jest cannot parse. Every worker's jest config swaps its
 * own relative `./logger` import for a silent test-support mock, and that
 * only works if nothing else pulls the real module in through a barrel
 * re-export. `http.ts` and `bootstrap.ts` carry no such baggage, so a test
 * exercising server.ts can import the bare package name safely.
 */

export {
  sendJson,
  str,
  authorized,
  matchApiKey,
  parseNamedApiKeys,
  readBody,
  createJsonRpcServer,
  DEFAULT_CALLER,
  type CallContext,
  type GenericWorkerError,
  type JsonRpcHandler,
  type NamedApiKey,
  type RawHandler,
  type CreateJsonRpcServerOptions,
} from './http';
export { runWorker, type RunWorkerOptions, type WorkerServerDeps } from './bootstrap';
