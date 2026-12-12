<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# UI models: a screen's behaviour is a reducer, tested in node

What a screen does — which fields a form enables, what a card adds or takes
off, what a list shows after a click, what request Save sends, what an
error leaves on screen — lives in a `*.model.ts` beside the component: a
state type, an action union, a reducer, and selectors for what the screen
derives (`canSave`, the select-all box, the request body). The component
holds `useReducer(reducer, props, init)`, makes the calls, dispatches what
the person did and what the server answered, and renders. The model's
`*.model.test.ts` beside it is the authority on that behaviour, runs in
milliseconds in `pnpm test`, and gates every merge.

- **Worked examples:** `app/(app)/agents/[agentId]/knowledge-panel.model.ts`
  (a React panel: list, selection, draft form, deletes) and, for the
  preview cards drawn in iframes (plain TypeScript, not React),
  `lib/mcp-widgets/src/email-compose.model.ts` (what Send sends, what is
  refused) and `chips.model.ts`. `lib/chat/stream-events.ts` is the
  oldest: the chat thread's stream reducer, shared with the server.
- **A model is pure.** `lib/ui-models.seam.test.ts` fails a `*.model.ts`
  that imports React, Next, a component or the data store, touches
  `window`/`document`/storage, fetches, sets a timer, reads the clock or
  draws a random id — pass the time or id in an action — or has no
  `*.model.test.ts` beside it.
- **Write the test as the screen's spec**, in the words a person would use
  ("a refused delete keeps the selection and shows why"): a sequence of
  actions folded through the reducer, then the state or a selector.
- **When you change a screen**, change or add its model and model tests in
  the same change. A component with rules still inline (`useState` and
  handlers deciding things) gets its model when you next change those
  rules; `docs/testing-tiers.md` lists what has moved.

# UI changes: the browser suite shows what only a browser can

The Playwright suite in `apps/web/e2e/*.spec.ts` is for what a model test
cannot show: that a page renders on the real server, routes and redirects,
fits a phone, keeps focus and keyboard where they belong, and that one path
end to end — a press in, the right request out, the answer drawn — reaches
the server. Add or update a spec when a change touches one of those, and
actually run it — don't just write the spec and assume it passes. A rule
("Save is off until both fields say something") goes in the model test,
not a press.

The whole suite, in three shards, gates every pull request and merge
queue entry as `e2e (memory store)` (`.github/workflows/ci.yml`); nothing
that can fail runs after a change reaches main, which only releases
("CI and releases", below). The tests tagged `@smoke` in their title
(`pnpm --filter renkei e2e:smoke`), one critical path per area and the
page crawl, are the quick local run. Tag a test `@smoke` only for a new
critical path no smoke test walks.
`llm-models.spec.ts` shows the harness end to end (empty state, a form, a
vendor call answered with `page.route`, a real save, a saved-state
screenshot, a phone-width pass); its form's rules are
`admin/llm-models/model-forms.model.test.ts`'s.

- **The suite** (`apps/web/playwright.config.ts`) runs the web app on the
  in-memory data store (`RENKEI_DATA_STORE=memory`, no Postgres) with its
  delegate and the background consumers a UI flow waits on in-process
  (`lib/memory-delegate.ts`, `lib/memory-workers.ts`), beside three
  stateless stubs: the sandbox worker, which also stands in for the hosts'
  APIs (`e2e/sandbox-stub.mjs`), an MCP server (`e2e/mcp-stub.mjs`) and a
  model (`e2e/llm-stub.mjs`). From `apps/web`:
  `npx playwright test <spec> [--project=desktop-light]` starts them all
  (a dev server, reused while it is up; `E2E_MEMORY_PORT` moves it), on
  four workers. It runs in CI as a production build, as
  `env -u DATABASE_URL CI=1 npx playwright test` does locally: CI builds
  once (`pnpm e2e:build`, with the server's environment from
  `e2e/server-env.ts`) and runs the `@smoke` tier on that build
  (`E2E_PREBUILT=1` starts `.next` as it is), which `e2e (memory store)`
  requires; on a push to main the full suite runs too, in three
  `--shard=i/3` jobs on the same build. The suite runs Playwright's full
  Chromium build headless (`channel: 'chromium'`), never its headless
  shell, which routes a redirected navigation past `page.route` and
  denies notifications. On a box whose Chromium doesn't match
  Playwright's, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to a full Chrome.
- **Every spec runs in `desktop-light`; `desktop-dark` runs only
  `DARK_SPECS`** in `playwright.config.ts`: specs that look at the theme
  (the screenshot gallery, a colour asserted on dark) or take their
  phone-width path in one of the two projects. Add a spec there only for
  one of those reasons.
- **A spec is a person in a browser.** Take the `person` fixture
  (`e2e/fixtures.ts`): a fresh subject signed in through the one
  test-only route (`app/api/test/session`) with its keys enrolled, roles
  by `test.use({ roles: [...] })`. A second person is another
  `createPerson(request)` (`e2e/support/person.ts`). Stage everything
  else through the REST routes the UI itself calls, with `page.request`
  (`POST /api/agents`, `/api/chat/chats` and `…/turns`, the admin
  routes; `e2e/support/` has the common ones). Specs import nothing of
  `@renkei/db` and write no SQL — `packages/db/src/store/seam.test.ts`
  holds `e2e/` to that.
- **Connectors connect for real** on fake grants
  (`packages/provider-grants/src/fake-oauth.ts`): register the org's app
  and follow the card's authorize route — `connectThrough`, `connectJira`
  (`e2e/support/connectors.ts`), `connectCodeHost` (`code-host.ts`). What
  only a vendor's own server produces is answered at the browser edge
  with `page.route`; a page whose data only a background loop writes
  shows its empty state.
- **The model is scripted where it is sent.** `addStubModel`
  (`e2e/support/stub-model.ts`) puts the stub on the roster; it answers
  the fixed `LLM_STUB_REPLY` (an agent run gets `finish_run`). To make it
  call tools, think, report usage or take its time, put a script block in
  an agent's instructions (`stubScript(steps)`) or append it to a prompt
  (`scripted(text, steps)`): each step is one reply, a tool round trip
  apart. The format is in `llm-stub.mjs`'s header.
- **Drive it, don't just render it**: click the button, fill the form,
  and assert on the resulting UI state — not just that the page loaded.
- **For mobile, just resize the viewport** —
  `page.setViewportSize({ width: 390, height: 844 })`, as
  `preferences-widths.spec.ts` does. There is no WebKit here; a spec that
  needs one (`voice-webkit.spec.ts`) skips without it.
- **Isolate what you create.** Per-person rows need no cleanup: nobody
  else has the subject. Organization-wide rows are shared by every test
  and both projects on the one server — models, connector configs, org
  settings, file shares, MCP servers — and agent names are unique
  org-wide: tag yours (`${testInfo.project.name}-${randomUUID().slice(0, 6)}`),
  scope assertions to them, delete them through the UI's own route
  afterwards, and never assert an org-wide list is empty from real data
  (answer it with `page.route`). A registration other specs connect
  through is switched on and left on, written the same by everyone.
- **Wait on the page, not the clock.** The org's settings, connector
  configs and model roster are cached for a minute in each server bundle
  in production; the suite sets `RENKEI_CONFIG_CACHE_TTL_MS=0`, so a
  switch a spec flips shows on the next request — assert it, don't poll
  for it. No `waitForTimeout`: wait for a response, a locator state, or
  `settled`/`painted`/`steady` (`e2e/support/settle.ts`). A model reply
  that must stay in flight while the test looks holds `until` a key the
  test lets go with `releaseStub`, rather than a long `delayMs`.
- **How long a look may take is said once**, in `playwright.config.ts`,
  by what the suite runs against: a dev server compiles a route the first
  time it is asked for one, a production build does not. A spec does not
  carry a "cold" allowance of its own on a page assertion; it gives a
  timeout only to something slow whatever serves it (a model's turn, a
  background job it polls). The ceilings are not waits — an assertion
  returns the moment it holds.
- **The first press after a navigation waits for `hydrated(page)`**
  (`e2e/support/settle.ts`): a server-rendered page shows its buttons
  before their handlers are attached, and a press in that gap does
  nothing and says nothing. Look for a fact that stays (the request's
  answer, the page as it ends up), not a label shown for a moment before
  the page redraws; and for a thing the app may make twice on a dev
  server (React mounts a component twice there), assert on all of them,
  not on the first.
- **No motion to wait out.** The suite runs with the OS's reduce-motion
  on (`reducedMotion` in `playwright.config.ts`), and the app ends every
  transition and animation at once under it (`app/globals.css`), so a
  slow CI CPU cannot stretch a slide or fade past a step's timeout. A
  context a spec opens itself (`browser.newContext`) passes
  `reducedMotion: 'reduce'` too. New motion respects the setting
  (`motion-safe:`, or `scrollMotion()` from `lib/hash-scroll.ts` for a
  scripted scroll).
- **Rules go in model tests, not presses** ("UI models", above). The spec
  drives only the path end to end: a value in, the right request out.
  Every press in an iframe is a chance for Chrome to route it by an old
  frame.
- **Shared org state is written the same by everyone.** A setting one
  spec needs and another overwrites (a connector's scopes, the
  organization default model) is a race, not a slow server: pin it where
  it is written (`SHARED_SETTINGS` in `e2e/support/connectors.ts`), or
  leave it untouched and answer the read with `page.route`
  (`llm-models.spec.ts`'s default badge).
- **Pitfalls.** A built app can hold hidden copies of a page's
  pieces (a streamed render, a responsive twin): scope to
  `getByRole('main')` or add `.filter({ visible: true })`. Chrome routes
  a press by what it last drew, not by the DOM: before pressing on
  something that has just appeared over or inside an iframe, wait with
  `pointerReaches` (`e2e/support/settle.ts`). A dev server
  whose pages reload in a loop (`page.goto` waiting on navigation after
  navigation, `✓ Compiled` over and over in its log) is running on a
  stale `.next/dev` — typically after files moved or dependencies changed
  under it. The suite's own server starts on an emptied one
  (`e2e/dev-server.sh`), so this is a server still up from before the
  change, reused: stop it and run again. Two runs at once share one
  server and its stubs, and the first to finish takes them down under
  the other: run one at a time. `next dev`
  also reloads every page when its environment changes, so a value the
  server needs is named in `playwright.config.ts`, never set at boot.
- **The tour walk is standalone.** `coach-marks-walk.spec.ts` walks every
  tour step by step with a screenshot each, for reviewing tour copy and
  placement; it is not in the suite or CI (`playwright.config.ts` ignores
  it unless `E2E_TOURS` is set). Run it when tours change:
  `pnpm --filter renkei e2e:tours`. `coach-marks.spec.ts` and
  `coach-marks-off.spec.ts` stay in the suite.
- **A new page** either gets a spec that opens and drives it, or a
  `CrawlPage` entry in `e2e/crawl/<area>.ts` (the crawl is the floor for
  pages no spec opens: it renders, no error page, its data shows).

# Type guards: `@renkei/guards`

Narrowing an `unknown` (a JSON body, a vendor's answer, a postMessage, an
error's cause) uses `isRecord`, `asRecord`, `recordOrNull` and `isString`
from `@renkei/guards` (`packages/guards`), in every app and package, the
preview cards' bundles included. `isRecord` is an object that is not null
and not an array. A local copy fails `packages/guards/src/no-copies.test.ts`;
a new general guard goes into the package with a test, not into a module.

# UI components: `@renkei/ui`

The looks the app repeats live in `@renkei/ui` (`packages/ui`): plain React
styled with the Tailwind classes the app uses, light and dark, with no Next
import. Use the component, or its class helper where the element is not
that component's (a link that reads as a button takes
`className={buttonClass()}`):

- **Buttons** — `Button` / `buttonClass(variant, size)`: primary,
  secondary, danger (red outline), dangerSolid (the confirming press),
  quiet. `IconButton` / `iconButtonClass(size)` for a press with no words;
  it requires a `label`. `chipClass()` for a pill that is pressed.
- **Fields** — `Input`, `Select`, `Textarea`, `Field` / `fieldClass(size, fit)`.
  `MultiSelect` narrows by several of a handful of options: what is chosen
  sits in the box as pills, the list under it ticks options on and off, and
  nothing chosen means everything (`multi-select.model.ts` says what a key
  and a tick do).
- **Surfaces** — `Card` / `cardClass(padding)`; `menuClass()` for a
  dropdown or popover and `MenuItem` / `menuItemClass()` for its rows;
  `dialogClass()` for a modal's panel; `insetClass()` for a small box
  inside a card. A menu's behaviour is `useMenu(open, root, onClose)`: a
  press outside and Escape close it, Escape gives the focus back to its
  button, and the arrow keys walk its `menuitem`s (`menu.model.ts` says
  which key does what). A dialog is the app's `Modal`
  (`components/modal.tsx`), never an overlay drawn by hand.
- **Badges** — `Badge` / `badgeClass(tone, variant, size)`. Nine tones, one
  spelling each: neutral, green, blue, amber and red say a state and mean
  the same everywhere; purple, indigo, orange and teal only tell kinds
  apart. A map from a state to a look holds `badgeToneClass(tone)`, not
  colour classes of its own. `Count` / `countClass(tone)` is a number on a
  solid dot.
- **Notices** — `Notice` / `noticeClass(tone)`.
- **Charts and data** — `BarChart` (side by side or `stacked`),
  `LineChart` (`area` for a wash under it), `HorizontalBarChart`,
  `ShareBar` and `DonutChart` (one whole in a handful of parts),
  `Stat` and `Sparkline`, `Legend`, and `DataTable` (sorts, searches,
  pages). They take `{ categories, series }` and draw one value axis;
  where the marks sit is `chart.model.ts`, and the table's rules are
  `table.model.ts`. Series colours are given out in a fixed order that
  was checked for colour-blind readers in both themes: add or reorder
  one only with a palette check. `ChartView` draws a whole chart
  request (`chart-spec.ts`: a kind, columns, rows) with its switch to a
  table. Code with no React to hand — a tool checking a request —
  imports the models and the request from `@renkei/ui/pure`.

A class string that spells one of these looks out again fails
`packages/ui/src/no-copies.test.ts`; a look that differs on purpose is not
a copy, and a new shared look goes into the package with a test, not into
a component file. Tailwind finds the package's classes through the
`@source` line in `app/globals.css`.

The same package is what a chat mockup imports as `"@renkei/ui"`
(`lib/mockups/document.ts` inlines it beside React, so nothing is
fetched). A mockup built from it, or one with `dark:` classes, is drawn in
the theme of the person looking at it; any other stays on a white page
(`followsTheme`, `lib/mockups/request.ts`).

A chart in a chat (`chat_show_chart`) is such a mockup with the code
written by the app: one line handing the request to `ChartView`, the rows
in it as data (`lib/mockups/chart.ts`). Its card, like any mockup that
says `interactive`, is live in the thread at the thread's width; a design
to look at stays a scaled picture that opens full screen. A preview's one
way to speak to the chat is `renkei.ask(question)` (`askChat` in the
package): the question is put in the person's message box, never sent. A
chart's rows are the model's own (`columns` and `rows` in the call) or
fetched by the tool, and then never pass through the model: the tool
answers with `chartToolResult` (the request in its result's
`structuredContent.chart`, and for the model a line on what was shown and
its first rows) and is named in `CHART_RESULT_TOOLS` — the app's own tools
only. `chat_show_chart` does this for a `source` (a CSV, TSV or Excel file
of the chat, or the table the person pasted: `lib/chat/chart-source.ts`),
shaped on the server in a few fixed steps — group and total, keep
columns, sort, top N (`lib/chart-data/`, pure and tested);
`powerbi_show_visual` for a DAX query; `mirth_show_statistics` for an
instance's channel counts. A new source is a tool that builds a table and
returns `chartToolResult`, plus its name in that list.

# The data store seam: pages read through `getDataStore()`

`@renkei/db` exposes a data store (`packages/db/src/store/`): domain-shaped
repositories under `store/domains/<name>/` (types, `postgres.ts`,
`memory.ts`, `scenarios.ts`), each with a Postgres implementation and an
in-memory JavaScript one. The memory store is a mock, not a database:
per-table arrays of rows shaped as Postgres returns them
(`store/memory/tables.ts`), stored, then returned filtered and in each
method's documented order. It knows no columns, keys or references, and
it does not replicate foreign keys, cascades, constraint error codes or
collation (strings sort by plain code-unit order). A domain's `memory.ts`
fills the fields its records show (ids, timestamps, status defaults)
where it inserts, refuses a duplicate only where a caller turns that into
behaviour (agent names "name taken", the running-turn and run-executor
tripwires, a taken connector or template name), and removes or unlinks
the dependent rows a delete visibly takes with it, in a few explicit
lines.

- **Nothing outside `packages/db` touches the database.** The connection
  never leaves the package: `@renkei/db` exports no `getDatabase()`,
  `getPool()` or handle-taking constructor. Pages, API routes, workers,
  shared packages, their scripts and their tests all call
  `getDataStore()`; logging and boot go through `createLogAdapter`,
  `checkDataStore()` and `closeDataStore()`. Statically,
  `packages/db/src/store/seam.test.ts` scans every app and package and
  fails any module that imports `kysely` or `pg`, builds a query, or
  deep-imports past `@renkei/db`; `e2e/` directories may not import
  `@renkei/db` or write SQL at all. The crawl spec
  (`apps/web/e2e/crawl.spec.ts`) loads, on the memory store alone, the
  pages no other spec opens.
- **Tests seed with the application's own code**: a unit or database test
  creates a row the way the app creates it (`agents.create`,
  `chats.create`, `agentRuns.createQueued` then `updateExecution`, …),
  reads it back with the store's reads, and uses per-run unique ids and
  subjects instead of cleaning up with deletes. `*.db.test.ts` and other
  database-gated tests run the same calls against Postgres when
  `DATABASE_URL` is set. What only the database can show (a trigger
  refusing an UPDATE) is tested in `packages/db`, which keeps its own
  connection. A Playwright spec goes one step further out and stages
  through the app's REST routes ("UI changes", above); it never calls
  the store.
- **A new or changed repository method** changes `types.ts`, `postgres.ts`
  and `memory.ts` together and gets at least one differential scenario in
  `scenarios.ts`: fixture rows plus a call, run against a freshly
  truncated Postgres and a fresh memory store seeded with the same rows
  (the fixture as Postgres stored it), answers required equal.
  `coverage.test.ts` fails any method without one. Lists have a defined
  order (ties broken explicitly); scenario values sort alike under a
  plain compare and the database's collation (no case or accent ties).
  Business rules (access, decryption, defaults) stay with the caller. See
  `packages/db/CLAUDE.md` for running it.
- **Unit tests run on Postgres or on a fake**, from `@renkei/db/testing`
  (the memory store is being removed: a test you write or change uses
  these, not `createMemoryDataStore`):
  - `useTestDataStore()` at the top of a file or describe block gives each
    test its own database, a copy of one migrated template (about 20 ms),
    registered as the data store and dropped after; `{ per: 'file' }`
    shares one across a file whose tests use their own ids. A test sees
    the schema and what the migrations seed, and nothing another test
    wrote. `db.seed({ table: [rows] })` is for state the application
    cannot write any more (a legacy row from before a migration): rows go
    in as given, with the database's own defaults filled.
  - `fakeDataStore({ sessions: { get: … } })` is a store that answers
    only what the test gives it and throws, naming the method, on any
    other call: for a test about something else that reads a row or two.
  - The server is `node scripts/test-db.mjs up` (root `pnpm test` starts
    it): Postgres with its data on a RAM disk and fsync off, in Docker
    where Docker answers, else the local Postgres 16 binaries. Each
    package's Jest config maps `@renkei/db/testing` beside `@renkei/db`.
- **The browser suite** ("UI changes", above) runs the web app on the
  memory store alone. Everything that has to share that store runs inside
  the one server, started by `instrumentation.ts`: the real delegate
  (`lib/memory-delegate.ts`) and the background consumers a UI flow waits
  on (`lib/memory-workers.ts`: the agents worker's run engine and action
  executor, and the event dispatcher, each from its worker's
  `src/embedded.ts`, woken the moment something is enqueued; no sweeps,
  ingest or schedule loops). The test-only sign-in route answers 404
  unless the memory store is active and the seed token matches, and
  connector grants are fake only there
  (`packages/provider-grants/src/fake-oauth.ts`).
- Outside the web app's memory mode `getDataStore()` is the Postgres
  store, so workers and shared packages go through it like the web app.
  What only Postgres can do stays inside a store method: queue claims
  (`FOR UPDATE SKIP LOCKED`, `queues.claim`), advisory locks
  (`advisoryLocks.withTryLock`), pgvector and full-text search; the
  memory store gives single-process equivalents.

# Logs: a line names the person, by name and email, and says what happened

Every `logger.*` call reads as a sentence about a person or an agent and
carries the shared attribute vocabulary (`docs/logging.md`): a person is
`...who(session)` in the web app (`lib/log-actor.ts`), `...(await
actorAttrs(subject))` elsewhere (`@renkei/db`) — `subject`, `user`,
`email`, `actor` ("Ada Lovelace (ada@example.com)"); an agent is
`...(await whichAgent(agentId))` / `agentAttrs` — `agentId`, `agent`,
`owner`, `ownerName`, `ownerEmail`, `ownerSubject`, the owner being who
the agent acts as. The message uses `{actor}` or `agent "{agent}" of
{owner}`, names things by what the person calls them, keeps ids in the
attributes unless the id is the handle a reader must follow, and ends a
warn or error with what did not happen (`…; nothing was saved`). An
attribute is searchable without being in the message; a placeholder with
no attribute prints literally, so a message only references keys that
are always set. The helpers never throw and cache for five minutes.

# CI and releases

Everything that can fail runs on the pull request and again in the merge
queue (`merge_group`), on the change as it will land: lint, typecheck, the
unit tests on Postgres, the whole browser suite, the data store contract,
the audit, CodeQL, and every image built, smoke-started and scanned. A
push to main runs none of it. Main releases: `release` tags the merge with
the next version and `publish` builds and pushes every image with it.

Every merge to main is a minor release. The version is the git tag
(`scripts/release-version.mjs`: the highest `vX.Y.Z` with its minor raised,
`v0.2.0` first), stamped into the images as `APP_VERSION`; package.json's
version is not read. A major release (`v1.0.0`) is a tag pushed by hand,
and the merges after it go on from there.
