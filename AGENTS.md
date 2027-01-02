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

The whole suite, by area, gates every pull request and merge queue entry
as `e2e (memory store)` (`.github/workflows/ci.yml`); nothing
that can fail runs after a change reaches main, which only releases
("CI and releases", below). The tests tagged `@smoke` in their title
(`pnpm --filter renkei e2e:smoke`), one critical path per area and the
page crawl, are the quick local run. Tag a test `@smoke` only for a new
critical path no smoke test walks.
`llm-models.spec.ts` shows the harness end to end (empty state, a form, a
vendor call answered with `page.route`, a real save, a saved-state
screenshot, a phone-width pass); its form's rules are
`admin/llm-models/model-forms.model.test.ts`'s.

- **The suite** (`apps/web/playwright.config.ts`) runs the web app once
  per Playwright worker, each server on a database of its own
  (`renkei_e2e_w<i>`, copied from the migrated test template as it
  starts, on the RAM-disk test Postgres) with its delegate and the
  background consumers a UI flow waits on in-process
  (`lib/embedded-delegate.ts`, `lib/embedded-workers.ts`), beside three
  stateless stubs: the sandbox worker, which also stands in for the hosts'
  APIs (`e2e/sandbox-stub.mjs`), an MCP server (`e2e/mcp-stub.mjs`) and a
  model (`e2e/llm-stub.mjs`). From `apps/web`:
  `npx playwright test <spec> [--project=desktop-light]` starts them all
  and the test Postgres, on a production build as CI runs: it builds the
  app first (Turbopack's cache makes a rebuild after a change a fraction
  of the first build) and starts one server per worker; `E2E_PREBUILT=1`
  starts `.next` as it is, for a rerun with nothing changed, and
  `E2E_APP_PORT` moves them. `E2E_DEV=1` runs on `next dev` instead, one
  server for the four workers, reused while it is up: it compiles each
  route the first time it is asked, often for longer than a look may
  take, so a first run on it fails where a build does not. CI builds once
  (`pnpm e2e:build`, with the servers' environment from
  `e2e/server-env.ts`) and runs the whole suite on that build in one job
  per area (`e2e/areas.ts`: vendors, code, cli, platform;
  `E2E_AREA=<area>` runs one, the larger as `--shard`s), which `e2e (memory store)`
  — the check's name from before — requires. A new spec is platform's
  unless `e2e/areas.ts` names it. The suite runs Playwright's full
  Chromium build headless (`channel: 'chromium'`), never its headless
  shell, which routes a redirected navigation past `page.route` and
  denies notifications. On a box whose Chromium doesn't match
  Playwright's, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to a full Chrome.
- **The app servers may not reach the internet.** `e2e/outbound-guard.mjs`
  refuses their requests to any host off this machine, and the run fails
  listing them (`e2e/outbound-teardown.ts`). A vendor the app calls gets a
  base-URL variable read in one place (`ATLASSIAN_API_BASE_URL`,
  `MICROSOFT_GRAPH_BASE_URL`, `GITHUB_API_BASE_URL`, …), which
  `e2e/server-env.ts` points at the sandbox stub, and the stub answers what
  the suite asks of it; the delegate honours the same variable
  (`STAND_IN_ENV`, apps/worker-delegate/src/providers.ts).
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
  and both projects on a server (with `E2E_DEV=1`, the one dev server
  serves all four workers) — models, connector configs, org settings, file shares, MCP
  servers — and agent names are unique org-wide: tag yours
  (`${testInfo.project.name}-${randomUUID().slice(0, 6)}`), scope
  assertions to them, delete them through the UI's own route afterwards,
  and never assert an org-wide list is empty from real data
  (answer it with `page.route`). A registration other specs connect
  through is switched on and left on, written the same by everyone.
- **Wait on the page, not the clock.** The org's settings, connector
  configs and model roster are cached for a minute in each server bundle
  in production; the suite sets `RENKEI_CONFIG_CACHE_TTL_MS=0`, so a
  switch a spec flips shows on the next request — assert it, don't poll
  for it. No `waitForTimeout`: wait for a response, a locator state, or
  `settled`/`painted`/`steady` (`e2e/support/settle.ts`). A model reply
  that must stay in flight while the test looks holds `until` a key the
  test lets go with `releaseStub`, rather than a long `delayMs`: no clock
  ends the hold, only the release or the app hanging up, so release it in
  a `finally` too.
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
- **Review screenshots are a review run too.** No test compares a picture,
  so a spec saves one only through `reviewShot` (`e2e/support/screens.ts`),
  which takes it only with `E2E_SCREENS` set:
  `pnpm --filter renkei e2e:screens` (the gallery, `screenshots.spec.ts`,
  then walks dark as well). A step that only frames a picture goes under
  `if (SCREENS)`.
- **A new page** either gets a spec that opens and drives it, or a
  `CrawlPage` entry in `e2e/crawl/<area>.ts` (the crawl is the floor for
  pages no spec opens: it renders, no error page, its data shows).

# Permissions: one question, asked in one place

What a person may do is theirs, whichever way they signed in: they hold
roles, a role is a name and a list of permissions (data, edited on
Organization › Roles), they may hold permissions of their own beside
them (Organization › Access, a person's page), and a session carries
what those add up to. Permissions only add: nothing takes one away but
removing it where it was given, or deactivating the person.

- **The catalogue is `lib/permissions.ts`.** A permission means something
  only where code asks for it, so it is code: an id, a label, a group. The
  groups are how they are ticked, one at a time or a group at once
  (`components/permission-checklist.model.ts`). A finer rule is a new
  entry there and a call below, nothing else.
- **Ask with `requirePermissions([...])`** (`lib/access.ts`): the signed-in
  person, when they hold every permission named, else null. `can(session,
...)` for a session already in hand. A server action, which cannot be
  placed by its address, asks with `getSessionWith(permission)`.
  `checkAccess([ROLE_OPERATOR])` is the older form and still answers for
  whoever runs any part of the organization; a new handler names its
  permission.
- **Every address asks for one.** The session guards refuse a page or
  route whose permission the person lacks, by its first path segment
  (`PERMISSION_OF_SEGMENT`); under Organization each section asks for its
  own (`ORGANIZATION_SECTIONS`), and a write that needs more than its
  address is a rule in `PERMISSION_OF_WRITE`.
  `lib/route-auth-coverage.test.ts` fails a new top-level page or route
  until it is placed there.
- **Nobody gives what they do not hold** (`beyondOwn`,
  `lib/admin-roles-route.ts`), Administrator is the one role that is not
  edited, and the last person holding it keeps it.
- **Who someone is when they first sign in** is the roles the
  organization set for that way of signing in (Organization › Sign-in,
  `signInDefaultRoles`); an invite carries the roles its newcomer gets
  (`lib/invites/`), and only someone who may invite makes one.
- **Inside a project or a space the organization sets the ceiling.** A
  project role needs a set of `project.*` permissions and a space grant a
  set of `space.*` (`lib/projects/ceiling.ts`, `lib/chat/space-ceiling.ts`):
  a project manager or a space's owner gives a role only within what the
  person holds, someone narrowed later acts as the highest role they still
  reach, and what is missing is asked of an administrator
  (`lib/access-requests.ts`, Organization › Requests).
- **A deactivated person holds nothing** and cannot be shared to; they
  stay listed where they were, marked inactive, until reactivated.
- **Nothing decides by how someone signed in**, or by `external`, which is
  a fact about a person and grants nothing.
- **A tour speaks only of what the person has**: a step says what it
  `needs` and is left out or reworded (`otherwise`) without it
  (`lib/coach-marks/select.ts`).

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
  `Switch` / `switchClass(checked)` for one thing that is on or off; it
  requires a `label`.
- **Fields** — `Input`, `Select`, `Textarea`, `Field` / `fieldClass(size, fit)`.
  `MultiSelect` narrows by several of a handful of options: what is chosen
  sits in the box as pills, the list under it ticks options on and off, and
  nothing chosen means everything (`multi-select.model.ts` says what a key
  and a tick do).
  `Combobox` chooses one of many: typing narrows the list, the arrows and
  Enter choose (`combobox.model.ts`). A person is always chosen with the
  app's `PersonCombobox`, and several with `PeopleCombobox`
  (`components/person-combobox.tsx`), never a `Select` of people or a
  suggestion list drawn by hand.
  `DateInput` and `TimeInput` are a day and a time of day: the browser's
  own picker in our box, with a placeholder while empty and a clear button
  (off with `clearable={false}` or `required`). A moment is one of each,
  side by side, never one field for both; a bare `type="date"`, `"time"`
  or `"datetime-local"` in the web app fails `no-copies.test.ts`.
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

# App themes: the look is data, drawn through Tailwind's variables

The look of the app is the organization's `app_themes` setting
(`packages/user-prefs/src/app-themes.ts`, seeded by migration 254): three
lists an administrator edits on Settings › General
(`components/app-themes-editor.tsx`), each with a default, of which a
person picks one of each in Preferences › Appearance beside
Auto/Light/Dark. A colour theme holds, for a light page and for a dark
one, a ramp of greys and a ramp of accent (eleven stops each, 50 to 950),
white, black and the page's own two colours. A font holds the families
words and code are set in. A spacing holds a size, the room around things
and how round corners are. The three are picked apart: a theme carries no
font, no spacing and no corners. A theme is edited on that screen; a font
and a spacing are a few values each and are imported as a JSON file, as a
code theme is. A new theme, font or spacing is a new entry in its list: a
later seed is a later migration, and no code names one. A font the app
ships is loaded in `app/layout.tsx` and named in `BUNDLED_FONTS`.

- **A look is drawn by a `<style>`** the layouts render
  (`components/app-theme-style.tsx`, from `appLookCss`) that gives other
  values to variables the app already reads: `--color-gray-*`,
  `--color-blue-*`, `--color-white`, `--color-black`, `--spacing`,
  `--radius-*`, `--font-sans`, `--font-mono`, and the app's own
  `--background`, `--foreground`, `--border`, `--muted`, `--app-font`,
  `--app-scale` (`app/globals.css` lists them). The app layout draws the
  person's picks; a page outside it (setup, the consent screen) the
  organization's defaults.
- **So a component styles with `gray-*` and `blue-*`**, `white`, `black`,
  the spacing scale and `rounded-sm` and up. A second family of grey
  (slate, zinc, neutral, stone), a literal hex and bare `rounded` stay as
  they are under every theme: `lib/app-theme-stragglers.test.ts` fails
  them. Red, amber and green say a state, purple, indigo, orange and teal
  tell kinds apart, and the chart series were checked as a set: no theme
  moves those. A file whose colours are someone else's (a vendor's logo)
  is named in that test with the reason.
- **A theme that is hard to read is refused when it is saved**
  (`appThemeProblems`): the pairs the app sets text in are held to WCAG
  AA. A new place where the app sets text on a pair no rule covers gets a
  rule there.
- **What is drawn in a frame is handed the theme**: a preview card gets
  the page's values as its own `--card-*` variables at its handshake
  (`cardThemeVariables`, `lib/app-theme.ts`), and a mockup or chart that
  follows the page's theme gets the theme's stylesheet in its document
  (`lib/mockups/document.ts`). A new framed surface does one of the two.
- **A pick is shown before it is saved** by a second `<style>` after the
  saved one (`previewAppTheme`), taken off when the form is left.
- **Code themes are a different thing** (`code-themes.ts`): the colours
  source code is drawn in, picked on their own.

# The data store seam: pages read through `getDataStore()`

`@renkei/db` exposes a data store (`packages/db/src/store/`): domain-shaped
repositories under `store/domains/<name>/` (`types.ts`, `postgres.ts`,
`scenarios.ts`), one Postgres implementation behind the `DataStore`
interface. Code depends on the interface, through `getDataStore()`, so a
test can hand it a store of its own: a real database of the test's own,
or a fake that answers the few calls the test is about (below).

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
  (`apps/web/e2e/crawl.spec.ts`) loads the pages no other spec opens.
- **Tests seed with the application's own code**: a unit or database test
  creates a row the way the app creates it (`agents.create`,
  `chats.create`, `agentRuns.createQueued` then `updateExecution`, …),
  reads it back with the store's reads, and uses per-run unique ids and
  subjects instead of cleaning up with deletes. `*.db.test.ts` files
  run the same calls on a database of their own (`useTestDataStore`,
  below); none waits for a `DATABASE_URL`, which CI does not set
  (`seam.test.ts` fails one that does). What only the database can show (a trigger
  refusing an UPDATE) is tested in `packages/db`, which keeps its own
  connection. A Playwright spec goes one step further out and stages
  through the app's REST routes ("UI changes", above); it never calls
  the store.
- **A new or changed repository method** changes `types.ts` and
  `postgres.ts` together and gets at least one scenario in
  `scenarios.ts`: fixture rows plus a call, run on a database of its own
  and its answer held to a Jest snapshot (`store/scenarios/`).
  `coverage.test.ts` fails any method without one. Lists have a defined
  order (ties broken explicitly). Business rules (access, decryption,
  defaults) stay with the caller. See `packages/db/CLAUDE.md` for writing
  and reviewing a snapshot.
- **Unit tests run on Postgres or on a fake**, from `@renkei/db/testing`:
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
- **The browser suite** ("UI changes", above) runs each app server as the
  whole app: started by `instrumentation.ts` when `RENKEI_E2E=1` and
  `DATABASE_URL` names a `renkei_e2e_` database (`e2eDatabaseActive()`),
  the real delegate (`lib/embedded-delegate.ts`) and the background
  consumers a UI flow waits on (`lib/embedded-workers.ts`: the agents
  worker's run engine and action executor, and the event dispatcher,
  each from its worker's `src/embedded.ts`, woken the moment this
  process enqueues something, `queueSignal`; no sweeps, ingest or
  schedule loops). The test-only sign-in route answers 404 unless both
  hold and the seed token matches, and connector grants are fake only
  there (`packages/provider-grants/src/fake-oauth.ts`): a deployment's
  database never opens them, whatever its flags say.
- `getDataStore()` is the Postgres store everywhere, so workers and
  shared packages go through it like the web app. What only Postgres can
  do stays inside a store method: queue claims (`FOR UPDATE SKIP
LOCKED`, `queues.claim`), advisory locks (`advisoryLocks.withTryLock`),
  pgvector and full-text search.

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
queue (`merge_group`), on the change as it will land: lint, the type
checks and unit tests on Postgres in groups side by side
(`scripts/test-groups.mjs`: web, db, vendors, workers, cli, platform), the whole
browser suite by area, the audit, CodeQL, and every image built,
smoke-started and scanned. Every group and area runs on every change. A change that adds a high or
critical CodeQL alert fails `checks` (`scripts/code-scanning-gate.mjs`). A
finding the code accepts is marked on the line before it,
`// codeql[<rule id>]`, with the reason above the marker: the gate lets
it by, and once merged its alert is dismissed on GitHub. A
push to main runs none of it. Main releases: `release` tags the merge with
the next version and `publish` builds and pushes every image with it.

Every merge to main is a minor release. The version is the git tag
(`scripts/release-version.mjs`: the highest `vX.Y.Z` with its minor raised,
`v0.2.0` first), stamped into the images as `APP_VERSION`; package.json's
version is not read. A major release (`v1.0.0`) is a tag pushed by hand,
and the merges after it go on from there.
