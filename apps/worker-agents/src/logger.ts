import { createLogger, ConsoleAdapter } from '@campfhir/bored-logs';
export { secure, redact } from '@campfhir/bored-logs';
import { HttpAdapter, type E2ESigningKeysJwk } from '@campfhir/bored-logs/adapters/http';
import { checkDataStore, createLogAdapter, migrateLogTables } from '@renkei/db';
import { requireLogCipher, type LogCipher } from './log-encryption';
import packageJson from '../package.json';

/**
 * The agents worker's logger — the same stack and env contract as
 * apps/worker's (console + Postgres/HTTP persistence, component attributes),
 * with THIS package's identity stamped on every row so a log line names
 * which process produced it. Structure mirrors apps/worker/src/logger.ts;
 * the two evolve together.
 */
const commit = process.env.GIT_COMMIT;
// The release the image was built as; a checkout has only package.json's.
const release = process.env.APP_VERSION || packageJson.version;
const version = commit ? `${release}+${commit}` : release;

export const logger = createLogger({
  application: packageJson.name,
  version,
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

/** See apps/worker/src/logger.ts — same two shapes, chosen by LOG_SHIP_ENDPOINT. */
export async function attachPersistentLogging(): Promise<void> {
  const endpoint = process.env.LOG_SHIP_ENDPOINT;
  if (endpoint) {
    attachHttpShipping(endpoint);
    return;
  }

  const ready = checkDataStore();
  if (!ready.ok) {
    logger.error(
      'the data store is not ready, so the Postgres log adapter was not attached; logging to console only: {error}',
      {
        component: 'worker-agents/logging',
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
      `FATAL [worker-agents/logging]: ${error instanceof Error ? error.message : String(error)}`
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
      'the Postgres log adapter could not be built, so it was not attached; logging to console only: {error}',
      {
        component: 'worker-agents/logging',
        error: String(built.err),
      }
    );
    return;
  }
  const adapter = built.val;
  try {
    await migrateLogTables(adapter);
  } catch (error) {
    logger.error('the log tables could not be migrated; logging to console only: {error}', {
      component: 'worker-agents/logging',
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  logger.addAdapter(adapter);
}

function attachHttpShipping(endpoint: string): void {
  const apiKey = process.env.LOG_SHIP_API_KEY;
  if (!apiKey) {
    logger.error('LOG_SHIP_ENDPOINT is set but LOG_SHIP_API_KEY is not; logging to console only', {
      component: 'worker-agents/logging',
      endpoint,
    });
    return;
  }

  const signingKeys = parseSigningKeys();

  const adapter = new HttpAdapter({
    endpoint,
    headers: { authorization: `Bearer ${apiKey}` },
    level: 'info',
    useBeaconOnUnload: false,
    encryption: signingKeys
      ? { clientId: process.env.LOG_SHIP_CLIENT_ID ?? 'renkei-worker-agents', signingKeys }
      : {},
    onError: (err) => {
      // Raw console on purpose: logger.error here would enqueue the failure
      // report into this same adapter, which is currently failing.
      console.error('[worker-agents/log-ship] delivery failed', err);
    },
  });
  adapter.start();
  logger.addAdapter(adapter);
  logger.info('shipping logs to {endpoint}, end-to-end encrypted under a {identity} identity', {
    component: 'worker-agents/logging',
    endpoint,
    identity: signingKeys ? 'persistent' : 'per-boot',
  });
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
    logger.error('LOG_SHIP_SIGNING_KEYS is malformed; using a per-boot identity: {error}', {
      component: 'worker-agents/logging',
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}
