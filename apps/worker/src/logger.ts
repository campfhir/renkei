import { createLogger, ConsoleAdapter } from '@campfhir/bored-logs';
import { HttpAdapter, type E2ESigningKeysJwk } from '@campfhir/bored-logs/adapters/http';
import { checkDataStore, createLogAdapter, migrateLogTables } from '@renkei/db';
import { requireLogCipher, type LogCipher } from './log-encryption';
import packageJson from '../package.json';

/**
 * The worker's logger — same stack as the web app's (console + Postgres
 * adapters, component attributes), so worker activity finally lands in the
 * logs table beside everything else instead of only in docker logs. Identity
 * comes from this package's manifest, so rows say which worker version
 * produced them.
 *
 * A single-process CLI needs no globalThis anchor: one module graph, one
 * evaluation.
 */
// GIT_COMMIT is baked in by docker-build.sh: every row names the exact
// build that produced it (0.1.0+sha), absent in bare local runs.
const commit = process.env.GIT_COMMIT;
// The release the image was built as; a checkout has only package.json's.
const release = process.env.APP_VERSION || packageJson.version;
const version = commit ? `${release}+${commit}` : release;

export const logger = createLogger({
  application: packageJson.name,
  version,
  // The reserved `application`/`version` options above stamp every record
  // for storage and for a custom `.template()`, but the console adapter's
  // default rendering only ever prints `record.attrs` (never those two
  // fields) — see ConsoleAdapter's fallback path in @campfhir/bored-logs.
  // Duplicating them into the `attributes` bag (the documented way to reuse
  // a name that collides with an option, like `version` here) is what makes
  // every printed console line carry application/version/commit, not just
  // an explicit boot line.
  attributes: {
    application: packageJson.name,
    version,
    commit: commit ?? 'dev',
  },
});

logger.addAdapter(
  new ConsoleAdapter({
    level: 'info',
    showTimestamp: true,
    showLevel: true,
    maskSecure: process.env.NODE_ENV === 'production',
  })
);

/**
 * Attach the persistence adapter — called from main() at boot. Two shapes,
 * chosen by LOG_SHIP_ENDPOINT:
 *
 * - Set: ship over HTTP to the web app's /api/logs, end-to-end encrypted
 *   (bored-logs v1 suite: signed envelope, AES-256-GCM body) and
 *   authenticated with the shared LOG_SHIP_API_KEY bearer key. The worker
 *   stops writing the logs table itself — the web app is the single writer.
 * - Unset: the original same-box shape, a PostgresAdapter straight at the
 *   shared database.
 *
 * Failure is reported, not fatal: a worker that can log only to stdout still
 * beats one that refuses to start.
 */
export async function attachPersistentLogging(): Promise<void> {
  const endpoint = process.env.LOG_SHIP_ENDPOINT;
  if (endpoint) {
    attachHttpShipping(endpoint);
    return;
  }

  const ready = checkDataStore();
  if (!ready.ok) {
    logger.error(
      'the Postgres log adapter was not attached because the data store is not ready; this worker logs to the console only: {error}',
      {
        component: 'worker/logging',
        error: String(ready.err),
      }
    );
    return;
  }
  // Encryption is mandatory on the direct-Postgres path: a missing or malformed
  // key is fatal, never a silent plaintext downgrade, so crash rather than write
  // secure() bodies in the clear.
  let cipher: LogCipher;
  try {
    cipher = requireLogCipher();
  } catch (error) {
    console.error(
      `FATAL [worker/logging]: ${error instanceof Error ? error.message : String(error)}`
    );
    process.exit(1);
  }
  const built = await createLogAdapter({
    level: 'info',
    encrypt: cipher.encrypt,
    decrypt: cipher.decrypt,
  });
  if (!built.ok) {
    logger.error(
      'the Postgres log adapter could not be built; this worker logs to the console only: {error}',
      {
        component: 'worker/logging',
        error: String(built.err),
      }
    );
    return;
  }
  const adapter = built.val;
  try {
    // Keeps the log tables current across bored-logs upgrades; runs DDL only
    // when something is missing (see migrateLogTables).
    await migrateLogTables(adapter);
  } catch (error) {
    logger.error(
      'the log tables could not be migrated; this worker logs to the console only: {error}',
      {
        component: 'worker/logging',
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return;
  }
  logger.addAdapter(adapter);
}

function attachHttpShipping(endpoint: string): void {
  const apiKey = process.env.LOG_SHIP_API_KEY;
  if (!apiKey) {
    logger.error(
      'LOG_SHIP_ENDPOINT is set but LOG_SHIP_API_KEY is not; no logs are shipped and this worker logs to the console only',
      {
        component: 'worker/logging',
        endpoint,
      }
    );
    return;
  }

  // A persistent signing identity keeps one pinned registration row across
  // restarts. Without it the adapter mints a fresh clientId per boot — still
  // correct (pinning never conflicts), just one registry row per boot.
  const signingKeys = parseSigningKeys();

  const adapter = new HttpAdapter({
    endpoint,
    headers: { authorization: `Bearer ${apiKey}` },
    level: 'info',
    useBeaconOnUnload: false,
    // Registration happens at `<endpoint>/register` (the adapter's default).
    // The default id is NOT packageJson.name: client ids are restricted to
    // [A-Za-z0-9._:-], and `@renkei/worker` fails on both @ and /.
    encryption: signingKeys
      ? { clientId: process.env.LOG_SHIP_CLIENT_ID ?? 'renkei-worker', signingKeys }
      : {},
    onError: (err) => {
      // Raw console on purpose: logger.error here would enqueue the failure
      // report into this same adapter, which is currently failing — a
      // feedback loop for the length of any outage.
      console.error('[worker/log-ship] delivery failed', err);
    },
  });
  // start() runs the periodic flush timer; without it batches would only
  // leave when batchSize fills, which on a quiet worker is never.
  adapter.start();
  logger.addAdapter(adapter);
  logger.info(
    'shipping logs to {endpoint}, end-to-end encrypted, under a {identity} signing identity',
    {
      component: 'worker/logging',
      endpoint,
      identity: signingKeys ? 'persistent' : 'per-boot',
    }
  );
}

/** LOG_SHIP_SIGNING_KEYS: the JWK pair `generate:log-ship-keys` prints. */
function parseSigningKeys(): E2ESigningKeysJwk | undefined {
  const raw = process.env.LOG_SHIP_SIGNING_KEYS;
  if (!raw) return undefined;
  try {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    const parsed = JSON.parse(raw) as E2ESigningKeysJwk;
    if (!parsed.publicJwk || !parsed.privateJwk) throw new Error('missing publicJwk/privateJwk');
    return parsed;
  } catch (error) {
    logger.error(
      'LOG_SHIP_SIGNING_KEYS is malformed; logs ship under a per-boot signing identity instead: {error}',
      {
        component: 'worker/logging',
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return undefined;
  }
}
