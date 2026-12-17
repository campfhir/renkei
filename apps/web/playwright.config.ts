/**
 * The UI suite on Postgres: one Next server per Playwright worker, each on
 * a database of its own (renkei_e2e_w<i>, copied from the migrated test
 * template as the server starts: packages/db/scripts/e2e-database.ts), on
 * the RAM-disk test server `node scripts/test-db.mjs up` starts. Nothing a
 * test writes org-wide reaches a test on another worker.
 *
 * Each server runs, in its own process and on its own database, the real
 * delegate (lib/embedded-delegate.ts) — so people enroll and chats open
 * their keys exactly as in a deployment — and the background consumers a
 * UI flow waits on (lib/embedded-workers.ts): the agents worker's run
 * engine and action executor, and the event dispatcher. Beside them start
 * three stateless stubs: the sandbox worker (:8092), a remote MCP server
 * (:8093) and a model (:8094, e2e/llm-stub.mjs).
 *
 * Specs sign in through the one test-only route (app/api/test/session,
 * via e2e/fixtures.ts → e2e/support/person.ts) and stage everything else
 * through the REST routes the UI itself calls.
 *
 * Locally as in CI: `pnpm e2e` or `npx playwright test <spec>` builds the
 * app (the first server's command; Turbopack's cache in .next/cache makes
 * a rebuild after a change take a fraction of the first) and starts one
 * server per worker — a production build answers a cold route in
 * milliseconds where a dev server compiles it first, often for longer than
 * a look may take. E2E_PREBUILT=1 starts a build already in `.next` (CI
 * builds once and hands it to each `--shard`; locally, a rerun with no
 * change since). E2E_DEV=1 runs on `next dev` instead, one server on :3100
 * for every worker (`next dev` instances would share .next/dev), reused
 * while it is up.
 */

import { readdirSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import {
  APP_BASE_URL,
  APP_SERVERS,
  appPort,
  DEV_SERVER,
  E2E_WORKERS,
  LLM_STUB_PORT,
  SANDBOX_STUB_PORT,
  SANDBOX_STUB_URL,
} from './e2e/constants';
import { appServerEnv, e2eDatabaseName } from './e2e/server-env';
import { areaFilter, areaOf, missingSpecs, parseArea } from './e2e/areas';

// A Chromium other than the one this Playwright version downloads (a
// sandbox's preinstalled browser): name it, and every project uses it.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const launchOptions = executablePath ? { executablePath, args: ['--no-sandbox'] } : {};
// Otherwise Playwright's own Chromium, and the full build, not the headless
// shell it picks by default (CI installs that build alone). The shell is an
// older headless that differs from Chrome where specs look: a navigation
// that a form or link sends on to another origin by a redirect (the OAuth
// consent page's answer to a client's loopback callback) never reaches
// page.route there, and Notification.permission stays "denied" after
// grantPermissions(['notifications']), so Preferences never subscribes.
// The full build in headless mode behaves as the Chrome people run.
const channel = executablePath ? undefined : 'chromium';

// The screenshot gallery (screenshots.spec.ts) asserts what each page
// shows in every run, but takes its pictures, and walks the dark theme
// too, only when asked: `E2E_SCREENS=1`, a review run like the tours.
// No picture is compared with anything, so in CI they were only kept.
const SCREENS = Boolean(process.env.E2E_SCREENS);

// The specs desktop-dark runs. Every other spec runs once, in light: its
// behaviour does not depend on the theme. These either look at the theme
// (GitHub's mark inverted on dark) or take their phone-width paths in one
// of the two projects, so both halves need both.
const DARK_SPECS = [
  // The theme itself.
  ...(SCREENS ? ['screenshots.spec.ts'] : []),
  'connector-logos.spec.ts',
  // One project walks the phone-width path, the other the desktop one.
  'code.spec.ts',
  'branch-switcher.spec.ts',
  'code-file-management.spec.ts',
  'code-notebook.spec.ts',
  'project-pulls-commits.spec.ts',
  // Each tab of a project's page, photographed in both themes.
  'project-tabs.spec.ts',
];

// The tour walk (every tour, every step, a screenshot each) is a standalone
// review run, not part of the suite or CI: `pnpm --filter renkei e2e:tours`.
const TOURS = Boolean(process.env.E2E_TOURS);
// The before/after capture of the high-use screens (ab-screens.spec.ts) is
// the same: a review run, started with `E2E_AB=before` or `E2E_AB=after`.
const AB = Boolean(process.env.E2E_AB);

// One area of the suite (e2e/areas.ts), as CI runs it; unset, all of them.
const AREA = parseArea(process.env.E2E_AREA);
const missing = missingSpecs(readdirSync(path.join(import.meta.dirname, 'e2e')));
if (missing.length > 0) {
  throw new Error(`e2e/areas.ts names specs with no file: ${missing.join(', ')}`);
}
const STANDALONE = [
  ...(TOURS ? [] : ['coach-marks-walk.spec.ts']),
  ...(AB ? [] : ['ab-screens.spec.ts']),
];
const area = AREA ? areaFilter(AREA) : {};

/**
 * How long a look may take is a fact about what answers it, so it is said
 * once, here, not in every spec. `next dev` compiles a route the first
 * time it is asked for one — seconds, more with four workers asking at
 * once — where a production build answers a first hit in well under one.
 * These are ceilings, not waits: an assertion returns the moment it holds,
 * so a passing test is no slower for them; only a failing one takes
 * longer to say so. A spec keeps a timeout of its own only for something
 * that is slow whatever serves it (a model's turn, a checkout).
 */
const DB_SCRIPT = 'pnpm --dir ../../packages/db exec tsx scripts/e2e-database.ts';

/** App server `index`: its database made afresh, then the app on its port. */
function appServer(index: number) {
  const port = appPort(index);
  // A built server keeps idle connections well past Node's 5 seconds:
  // otherwise one it closes just as a spec's request reuses it fails
  // that request with ECONNRESET, which four busy workers hit now and then.
  const start = `pnpm start -p ${port} --keepAliveTimeout 120000`;
  // Without a build handed to it, the first server's command builds:
  // Playwright starts the next server once that one answers. The dev
  // server starts on an emptied .next/dev (e2e/dev-server.sh): one left by
  // an earlier run reloads every page in a loop once the source has
  // changed under it.
  const app = process.env.E2E_PREBUILT
    ? start
    : DEV_SERVER
      ? `bash e2e/dev-server.sh ${port}`
      : index === 0
        ? `pnpm build && ${start}`
        : start;
  return {
    command: `${DB_SCRIPT} ${e2eDatabaseName(index)} && ${app}`,
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    env: appServerEnv(index),
  };
}

const ASSERTION_TIMEOUT = DEV_SERVER ? 30_000 : 10_000;
const TEST_TIMEOUT = DEV_SERVER ? 180_000 : 60_000;

export default defineConfig({
  testDir: './e2e',
  testIgnore: [...STANDALONE, ...(area.testIgnore ? [area.testIgnore] : [])],
  ...(area.testMatch ? { testMatch: area.testMatch } : {}),
  outputDir: 'test-results',
  // Fails the run when an app server asked for a host off this machine
  // (e2e/outbound-guard.mjs writes each one down).
  globalTeardown: './e2e/outbound-teardown.ts',
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  timeout: TEST_TIMEOUT,
  expect: { timeout: ASSERTION_TIMEOUT },
  fullyParallel: true,
  // The box's four CPUs (a GitHub ubuntu-latest runner has as many) keep
  // four browsers busy.
  workers: E2E_WORKERS,
  use: {
    // The worker's own server (e2e/constants.ts).
    baseURL: APP_BASE_URL,
    timezoneId: 'UTC',
    locale: 'en-US',
    // A failure keeps its trace and a screenshot (test-results/; CI uploads
    // them from a failed shard); a pass leaves nothing behind.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    channel,
    launchOptions,
    // The OS's "reduce motion" on: the app ends every transition and
    // animation at once (app/globals.css), so no step waits out a slide or
    // fade that a busy CI CPU has stretched past its timeout.
    contextOptions: { reducedMotion: 'reduce' },
  },
  projects: [
    {
      name: 'desktop-light',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        colorScheme: 'light',
        launchOptions,
      },
    },
    {
      name: 'desktop-dark',
      testMatch: DARK_SPECS.filter((spec) => !AREA || areaOf(spec) === AREA),
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        colorScheme: 'dark',
        launchOptions,
      },
    },
  ],
  webServer: [
    {
      // The RAM-disk test Postgres (scripts/test-db.mjs), whose databases
      // the app servers use; left running afterwards, like a dev server.
      // Started first: Playwright starts these one after another.
      command: 'node ../../scripts/test-db.mjs up && exec tail -f /dev/null',
      port: Number(new URL(process.env.TEST_DATABASE_URL ?? 'postgres://x@127.0.0.1:54329/').port),
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      // A stand-in sandbox worker (e2e/sandbox-stub.mjs): Code pages, the
      // chat's sandbox tools, Bitbucket's and Jira administration's APIs.
      // No vendor's OAuth: connect flows are the suite's own fake
      // grants (packages/provider-grants/src/fake-oauth.ts).
      // SANDBOX_STUB_PORT moves it.
      command: `SANDBOX_STUB_PORT=${SANDBOX_STUB_PORT} node e2e/sandbox-stub.mjs`,
      url: `${SANDBOX_STUB_URL}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      // A stand-in remote MCP server with its own OAuth (e2e/mcp-stub.mjs).
      command: 'node e2e/mcp-stub.mjs',
      url: `http://127.0.0.1:${process.env.E2E_MCP_STUB_PORT ?? 8093}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      // A stand-in model (e2e/llm-stub.mjs): the fixed reply that lets an
      // agent run or a chat turn finish.
      command: 'node e2e/llm-stub.mjs',
      url: `http://127.0.0.1:${LLM_STUB_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    ...Array.from({ length: APP_SERVERS }, (_, index) => appServer(index)),
  ],
});
