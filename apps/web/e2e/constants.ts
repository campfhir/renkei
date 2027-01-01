/**
 * Shared by playwright.config.ts and the specs.
 *
 * The suite runs one app server per Playwright worker, each on its own
 * database (renkei_e2e_w<i>, copied from the migrated test template when
 * the server starts), so nothing a test writes org-wide reaches a test in
 * another worker. A dev server (E2E_DEV=1, below) is one server for every
 * worker: `next dev` instances would share .next/dev.
 *
 * The seed token is no secret: it only opens the sign-in route
 * (app/api/test/session) on a server whose database is one of the suite's
 * own (@renkei/db's e2eDatabaseActive), which holds nothing but what the
 * suite staged.
 */

export const E2E_WORKERS = 4;
/**
 * Whether the suite runs on `next dev` rather than a production build: only
 * when asked, with E2E_DEV=1, and never in CI. A build is what CI runs, and
 * answers a route the first time it is asked for one; a dev server
 * compiles it then, for seconds, and recompiles what changes under it.
 */
export const DEV_SERVER =
  process.env.E2E_DEV === '1' && !process.env.CI && !process.env.E2E_PREBUILT;
/**
 * The app servers playwright.config.ts starts: one per worker on a build,
 * one dev server for them all. Every worker inherits what decides it.
 */
export const APP_SERVERS = DEV_SERVER ? 1 : E2E_WORKERS;
/** E2E_APP_PORT moves them, so several checkouts can each run their own. */
export const APP_PORT_BASE = Number(process.env.E2E_APP_PORT ?? 3100);

/** Server `index`'s port; its delegate listens on the next one up. */
export function appPort(index: number): number {
  return APP_PORT_BASE + 10 * index;
}

/**
 * The server this process talks to: a Playwright worker's own (its
 * TEST_PARALLEL_INDEX, which a restarted worker keeps), or the first one
 * in the config's process.
 */
export const APP_INDEX = Number(process.env.TEST_PARALLEL_INDEX ?? 0) % APP_SERVERS;
export const APP_PORT = appPort(APP_INDEX);
export const APP_BASE_URL = `http://127.0.0.1:${APP_PORT}`;
export const E2E_SEED_TOKEN = 'e2e-seed-token';
/**
 * The key the app presents to its in-process delegate
 * (lib/embedded-delegate.ts): named up front, so the dev server's
 * environment never changes under it.
 */
export const E2E_DELEGATE_API_KEY = 'e2e-delegate-key';
/**
 * TOKEN_ENCRYPTION_KEY of the suite's servers (the org-wide secrets key:
 * connector and model API keys), fixed for the same reason: a dev server
 * whose environment changes rebuilds. A test key, for databases that hold
 * fixtures only.
 */
export const E2E_TOKEN_ENCRYPTION_KEY = 'cmVua2VpLWUyZS1tZW1vcnktdG9rZW4ta2V5LTMyYiE=';
/** LOG_ENCRYPTION_KEY of the suite's servers, which keep their log table too. */
export const E2E_LOG_ENCRYPTION_KEY = 'cmVua2VpLWUyZS1sb2ctZW5jcnlwdGlvbi1rZXktMzI=';
/**
 * The stand-in model (e2e/llm-stub.mjs): an OpenAI-compatible base URL to
 * give a model on the admin roster, and the one reply it ever makes — an
 * agent run's finish_run summary, or a chat turn's text.
 */
/**
 * The sandbox stub (e2e/sandbox-stub.mjs), which also stands in for
 * Bitbucket and Jira administration. SANDBOX_STUB_PORT moves it, for a
 * checkout that runs its own copy beside another's.
 */
export const SANDBOX_STUB_PORT = Number(process.env.SANDBOX_STUB_PORT ?? 8092);
export const SANDBOX_STUB_URL = `http://127.0.0.1:${SANDBOX_STUB_PORT}`;
export const LLM_STUB_PORT = Number(process.env.E2E_LLM_STUB_PORT ?? 8094);
export const LLM_STUB_BASE_URL = `http://127.0.0.1:${LLM_STUB_PORT}/v1`;
export const LLM_STUB_REPLY = 'The stub model finished the work.';
/** What it says of a picture it is asked to digest. */
export const LLM_STUB_PICTURE = 'A picture the stub model looked at.';
/**
 * The SETUP_SECRET the server runs with, so setup.spec.ts can present the
 * right one and a wrong one. An exported environment wins, the way every
 * other variable the config passes through does.
 */
export const E2E_SETUP_SECRET = process.env.SETUP_SECRET || 'e2e-setup-secret-0123456789abcdef';
/** The super admin's secret on the suite's servers (lib/super-admin.ts). */
export const E2E_SUPER_ADMIN_SECRET = 'e2e-super-admin-secret-0123456789abcdef';
