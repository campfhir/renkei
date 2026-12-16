/**
 * invariant: on a build, one Next server per Playwright worker, each on a
 * database of its own (renkei_e2e_w<i>, copied from the migrated test
 * template as the server starts: packages/db/scripts/e2e-database.ts), on
 * the RAM-disk test server `node scripts/test-db.mjs up` starts. Nothing a
 * test writes org-wide reaches a test on another worker.
 *
 * why: each server runs the real delegate (lib/embedded-delegate.ts), so
 * people enroll and chats open their keys exactly as in a deployment, and
 * the background consumers a UI flow waits on (lib/embedded-workers.ts).
 *
 * why: locally (`pnpm e2e` or `npx playwright test <spec>`) there is one dev
 * server on :3100 for every worker, because `next dev` instances would
 * share .next/dev. In CI the app is built and one server per worker
 * started instead: a production build answers a cold route in
 * milliseconds where dev compiles it first. E2E_PREBUILT=1 starts a build
 * already in `.next` (CI builds once and hands it to each `--shard`).
 */

import { readdirSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import {
  APP_BASE_URL,
  APP_SERVERS,
  appPort,
  E2E_WORKERS,
  LLM_STUB_PORT,
  SANDBOX_STUB_PORT,
  SANDBOX_STUB_URL,
} from './e2e/constants';
import { appServerEnv, e2eDatabaseName } from './e2e/server-env';
import { areaFilter, areaOf, missingSpecs, parseArea } from './e2e/areas';

// why: for a Chromium other than the one this Playwright version downloads
// (a sandbox's preinstalled browser): name it, and every project uses it.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const launchOptions = executablePath ? { executablePath, args: ['--no-sandbox'] } : {};
// vendor: otherwise Playwright's own Chromium in the full build, not the
// headless shell it picks by default (CI installs that build alone). The
// shell is an older headless that differs from Chrome where specs look: a
// navigation that a form or link sends on to another origin by a redirect
// (the OAuth consent page's answer to a client's loopback callback) never
// reaches page.route there, and Notification.permission stays "denied"
// after grantPermissions(['notifications']), so Preferences never
// subscribes. The full build in headless mode behaves as the Chrome
// people run.
const channel = executablePath ? undefined : 'chromium';

// why: the screenshot gallery (screenshots.spec.ts) asserts what each page
// shows in every run, but takes its pictures, and walks the dark theme
// too, only when asked: `E2E_SCREENS=1`, a review run like the tours.
// No picture is compared with anything, so in CI they were only kept.
const SCREENS = Boolean(process.env.E2E_SCREENS);

// why: every other spec runs once, in light, because its behaviour does not
// depend on the theme. These either look at the theme (GitHub's mark
// inverted on dark) or take their phone-width paths in one of the two
// projects, so both halves need both.
const DARK_SPECS = [
  // why: looks at the theme itself.
  ...(SCREENS ? ['screenshots.spec.ts'] : []),
  'connector-logos.spec.ts',
  // why: one project walks the phone-width path, the other the desktop one.
  'code.spec.ts',
  'branch-switcher.spec.ts',
  'code-file-management.spec.ts',
  'code-notebook.spec.ts',
  'project-pulls-commits.spec.ts',
  // why: each tab of a project's page is photographed in both themes.
  'project-tabs.spec.ts',
];

// why: the tour walk (every tour, every step, a screenshot each) is a standalone
// review run, not part of the suite or CI: `pnpm --filter renkei e2e:tours`.
const TOURS = Boolean(process.env.E2E_TOURS);
// why: the before/after capture of the high-use screens (ab-screens.spec.ts)
// is the same: a review run, started with `E2E_AB=before` or `E2E_AB=after`.
const AB = Boolean(process.env.E2E_AB);

// invariant: one area of the suite (e2e/areas.ts), as CI runs it; unset, all of them.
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
 * why: how long a look may take is a fact about what answers it, so it is
 * said once, here, not in every spec. `next dev` compiles a route the
 * first time it is asked for one (seconds, more with four workers asking
 * at once) where a production build answers a first hit in well under one.
 *
 * invariant: these are ceilings, not waits. An assertion returns the moment
 * it holds, so a passing test is no slower for them; only a failing one
 * takes longer to say so. A spec keeps a timeout of its own only for
 * something that is slow whatever serves it (a model's turn, a checkout).
 */
const DEV_SERVER = !process.env.E2E_PREBUILT && !process.env.CI;

const DB_SCRIPT = 'pnpm --dir ../../packages/db exec tsx scripts/e2e-database.ts';

function appServer(index: number) {
  const port = appPort(index);
  // vendor: a built server must keep idle connections well past Node's 5
  // seconds. Otherwise one it closes just as a spec's request reuses it
  // fails that request with ECONNRESET, which four busy workers hit now
  // and then.
  const start = `pnpm start -p ${port} --keepAliveTimeout 120000`;
  // why: the dev server starts on an emptied .next/dev (e2e/dev-server.sh):
  // one left by an earlier run reloads every page in a loop once the
  // source has changed under it. CI without a build builds in the first
  // server's command: Playwright starts the next server once that one
  // answers.
  const app = process.env.E2E_PREBUILT
    ? start
    : process.env.CI
      ? index === 0
        ? `pnpm build && ${start}`
        : start
      : `bash e2e/dev-server.sh ${port}`;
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
  // why: fails the run when an app server asked for a host off this machine
  // (e2e/outbound-guard.mjs writes each one down).
  globalTeardown: './e2e/outbound-teardown.ts',
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  timeout: TEST_TIMEOUT,
  expect: { timeout: ASSERTION_TIMEOUT },
  fullyParallel: true,
  // why: the box's four CPUs (a GitHub ubuntu-latest runner has as many) keep
  // four browsers busy.
  workers: E2E_WORKERS,
  use: {
    baseURL: APP_BASE_URL,
    timezoneId: 'UTC',
    locale: 'en-US',
    // why: a failure keeps its trace and a screenshot (test-results/; CI uploads
    // them from a failed shard); a pass leaves nothing behind.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    channel,
    launchOptions,
    // why: with the OS's "reduce motion" on, the app ends every transition and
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
      // why: the RAM-disk test Postgres (scripts/test-db.mjs), whose databases
      // the app servers use, is left running afterwards, like a dev server.
      // It is started first: Playwright starts these one after another.
      command: 'node ../../scripts/test-db.mjs up && exec tail -f /dev/null',
      port: Number(new URL(process.env.TEST_DATABASE_URL ?? 'postgres://x@127.0.0.1:54329/').port),
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      // why: the stand-in sandbox worker (e2e/sandbox-stub.mjs) answers for
      // the Code pages, the chat's sandbox tools, and Bitbucket's and Jira
      // administration's APIs. It needs no vendor's OAuth: connect flows are
      // the suite's own fake grants
      // (packages/provider-grants/src/fake-oauth.ts).
      command: `SANDBOX_STUB_PORT=${SANDBOX_STUB_PORT} node e2e/sandbox-stub.mjs`,
      url: `${SANDBOX_STUB_URL}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: 'node e2e/mcp-stub.mjs',
      url: `http://127.0.0.1:${process.env.E2E_MCP_STUB_PORT ?? 8093}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      // why: the stand-in model (e2e/llm-stub.mjs) gives the fixed reply that
      // lets an agent run or a chat turn finish.
      command: 'node e2e/llm-stub.mjs',
      url: `http://127.0.0.1:${LLM_STUB_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    ...Array.from({ length: APP_SERVERS }, (_, index) => appServer(index)),
  ],
});
