import type { Server } from 'node:http';
import { loadKeyring } from '@renkei/crypto';
import { checkDataStore, closeDataStore } from '@renkei/db';
import { watchLogLevel } from '@renkei/settings';
import type { WorkerLogger } from './logger';
import { parseNamedApiKeys, type NamedApiKey } from './http';

/**
 * why: every egress worker's `main()` was hand-copied into worker-mirth,
 * worker-onbase, worker-admanager and worker-fileshares, differing only in
 * the worker's name, its env var prefix and its default port. `runWorker`
 * is that body taking those three as parameters.
 *
 * Each worker's own thin `./logger.ts` stays a real, separate file rather
 * than being re-exported through here, so its jest config can go on mapping
 * the relative `./logger` import to its silent test-support mock.
 */
export interface WorkerServerDeps {
  encryptionKey: Buffer;
  /** why: flat, for a worker that does not tell its callers apart. */
  apiKeys: string[];
  /**
   * invariant: the same keys with the caller each was issued to:
   * `${envPrefix}_API_KEYS` as `name=key,…`, and `${envPrefix}_API_KEY`
   * under `defaultCallerName`.
   */
  namedApiKeys: NamedApiKey[];
}

export interface RunWorkerOptions {
  /** example: 'worker-admanager', stamped on log lines and fatal-error prefixes. */
  name: string;
  /** example: 'ADMANAGER_WORKER', read as `${envPrefix}_API_KEY`, `${envPrefix}_PORT`. */
  envPrefix: string;
  defaultPort: number;
  /**
   * invariant: the caller name the plain `${envPrefix}_API_KEY` keys carry,
   * for a worker that authorizes per caller (the delegate names it `web`).
   * Default `default`.
   */
  defaultCallerName?: string;
  /**
   * invariant: the exact object `createWorkerLogger` returned. It is bound
   * to this worker's own `application`/`version` attributes, so the
   * `logger.info('… {application} {version} …', …)` below need not repeat
   * them per call.
   */
  logger: WorkerLogger['logger'];
  attachPersistentLogging: () => Promise<void>;
  createServer: (deps: WorkerServerDeps) => Server;
}

export async function runWorker(options: RunWorkerOptions): Promise<void> {
  const { name, envPrefix, logger } = options;

  function fatal(message: string): never {
    console.error(`FATAL [${name}]: ${message}`);
    process.exit(1);
  }

  await options.attachPersistentLogging();
  // why: every adapter starts at info, which holds only for the few seconds
  // before the database is reachable. Once it is, the org `logLevel` dial
  // (packages/settings) governs, polled and reapplied here so a saved
  // change takes effect without restarting this process.
  watchLogLevel(logger);

  const namedApiKeys = parseNamedApiKeys(process.env, envPrefix, options.defaultCallerName);
  const apiKeys = namedApiKeys.map((entry) => entry.key);
  if (apiKeys.length === 0) {
    fatal(
      `${envPrefix}_API_KEY (comma-separated bearer keys) or ${envPrefix}_API_KEYS (name=key,…) is required`
    );
  }

  const key = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!key.ok) {
    fatal('TOKEN_ENCRYPTION_KEY must be 32 bytes base64 (openssl rand -base64 32)');
  }

  const ready = checkDataStore();
  if (!ready.ok) fatal(`database unavailable: ${ready.err.message ?? ready.err.type}`);

  const portEnv = process.env[`${envPrefix}_PORT`];
  const port = Number(portEnv ?? String(options.defaultPort));
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    fatal(`${envPrefix}_PORT is not a usable port: ${portEnv}`);
  }

  const server = options.createServer({
    encryptionKey: key.val,
    apiKeys,
    namedApiKeys,
  });
  server.listen(port, '0.0.0.0', () => {
    logger.info('started {application} {version}, listening on port {port}', {
      component: `${name}/server`,
      port,
    });
  });

  const shutdown = (signal: string): void => {
    logger.info('received {signal}; closing the server, then stopping', {
      component: `${name}/server`,
      signal,
    });
    server.close(() => {
      void (async () => {
        await logger.flush();
        await closeDataStore();
        process.exit(0);
      })();
    });
    // why: no forced exit. In-flight requests are bounded by this server's
    // own upstream timeouts; if close() cannot drain within that horizon
    // something is wedged and the container's stop timeout should win.
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
