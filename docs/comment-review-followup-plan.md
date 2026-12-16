# Plan: what the comment review turned up in the code

The comment review (December 2026) changed comments only. Along the way its
reviewers reported 471 places where a comment and its code disagreed
(`docs/comment-review-contradictions.md`), and the test runs showed two tests
that fail only when everything runs at once. This plan turns those into
tasks small enough to hand to one worker each.

Nothing below is verified unless it says "Checked". A report is a lead, not
a fact: the first step of every task is to confirm it against the code as it
is now.

## How to work a task

1. Read `AGENTS.md` at the repository root first. Its rules hold for every
   task (the data store seam, `@renkei/guards`, the log-line wording, the
   comment tags, model tests beside a screen).
2. Do one task per branch and per change. Do not fold two tasks together.
3. **Confirm first.** Open the file named in the task and do the "Check"
   step. Write down what you found in one or two sentences.
   - If the code already does the right thing, the task is "not a bug":
     change nothing, say so, and stop.
   - If you cannot tell, stop and say what you could not determine. Do not
     guess.
4. **Write the failing test before the fix**, in the test file the task
   names (or the existing test file beside the code). Run it and see it
   fail for the reason you expect.
5. Make the smallest change that makes the test pass. No renames, no
   tidying, no other fixes in the same change.
6. Run, from the repository root, and all must pass:
   - `npx eslint <the files you changed>`
   - `npx prettier --check <the files you changed>`
   - `pnpm --filter <package> typecheck`
   - `pnpm --filter <package> test` (start the database first with
     `node scripts/test-db.mjs up`)
7. A change under `apps/`, `packages/` or `docker/` that a person could
   notice needs a changelog entry; `node scripts/changelog.mjs check` says
   whether one is missing.
8. Report: what you checked, what you found, what you changed, the test you
   added, and the output of step 6.

### When to stop and ask instead of fixing

Tasks marked **Decide** change who can see or do something. For those, do
steps 1 to 3 only, then write up what the code does today and the options.
The owner chooses; nobody implements a Decide task before that.

Also stop and ask if:

- the fix needs a new database column, a migration or a new store method;
- the fix would change more than about 40 lines of code outside tests;
- a test you did not write starts failing and you do not understand why;
- the comment and the code disagree and you cannot tell which one is right.

## Part A: access and privacy (do these first)

### A1. Bot memory is shown to people who are not the owner — Decide

- **Where:** `apps/web/app/(app)/agents/[agentId]/page.tsx`, the line
  `<MemoryPanel agentId={agentId} />` (about line 298), and
  `apps/web/app/(app)/agents/[agentId]/memory-panel.tsx`.
- **Reported:** the page renders for people the bot is shared with, not
  only its owner (`isOwner` can be false). `MemoryPanel` sits outside any
  `isOwner` check, and the memory is opened with the owner's key.
- **Checked:** the panel is rendered with no `isOwner` condition; the
  sections around it take `canEdit={isOwner}` or are wrapped in
  `isOwner ? … : null`.
- **Check:** follow `MemoryPanel` to the route or server function it reads
  from. Find out (a) whether that read checks the viewer is the owner,
  (b) whether a non-owner can add, edit or delete a memory through the
  panel's actions.
- **Options for the owner:** hide the panel from non-owners; show it
  read-only; or keep it as it is on purpose and say so in a `security:`
  comment.
- **Test once decided:** a model or route test: a viewer who is not the
  owner gets what the decision says (nothing, or a read-only list), and a
  write from them is refused.

### A2. A temporary chat can be read through a share or a space — Decide

- **Where:** `apps/web/lib/chat/access.ts`, `resolveChatAccess` (about
  lines 158 to 171).
- **Reported:** the comment says a temporary chat "is never anyone's but
  the asker's", but `!chat.temporary` guards only the project-manager
  branch. A temporary chat with an active grant, or inside a space the
  viewer can open, resolves as `viewer` in the branches above it.
- **Checked:** the grant branch and the space branch return before the
  `temporary` test.
- **Check:** can a temporary chat have a grant or a `spaceId` at all? Look
  at where chats are created (`chats.create` callers) and where a chat is
  shared or moved into a space. If neither can happen to a temporary chat,
  this is unreachable.
- **If unreachable:** not a bug in behaviour, but the rule depends on code
  far away. Propose moving the `temporary` test to the top of the function
  (owner first, then "temporary: nobody else"), which is a small fix the
  owner can approve.
- **If reachable:** write up how, and stop.
- **Test:** in the access test beside the file: a temporary chat with a
  grant, and one in a shared space, both resolve to `null` for a
  non-owner.

### A3. The logs tool does not refuse a caller with no Jira account — Decide

- **Where:** `apps/web/lib/mcp-tools/logs/index.ts`, the handler around
  lines 305 to 325.
- **Reported:** the module comment and the test header say a non-operator
  is scoped to the account behind their own Jira grant, and that the tool
  fails closed without one. The handler refuses only when both
  `context.accountId` and `context.subject` are missing, and it has
  already returned if `subject` is missing. So a caller with a subject and
  no Jira account is scoped by subject alone.
- **Check:** read the handler to its end. Is scoping by `subject` alone
  enough to keep a person to their own log lines? Compare with the web
  page's non-admin branch, which the comment at about line 317 says does
  the same thing.
- **Options:** the comment is out of date and subject scoping is the
  intended rule (fix the comment only); or the tool should refuse without
  a Jira account (code change).
- **Test once decided:** `apps/web/lib/mcp-tools/logs/` test: a caller
  with a subject and no account gets what the decision says.

### A4. Artifact access has a fifth way in that the header never listed

- **Where:** `apps/web/lib/chat/artifact-access.ts`,
  `resolveArtifactAccess`, the loop over `listFileProjects` near line 127.
- **Reported:** the header described four ways to reach an artifact
  (owner, shared with, space member, chat reader). The code has a fifth:
  any member of a project that holds the file reads it.
- **Checked:** the branch exists and carries its own `invariant:` comment,
  so it looks intended.
- **Do:** comment only. Add the project door to the header's list so the
  list is complete. Confirm there is a test for the project door in the
  test file beside it; if there is none, add one (a project member reads,
  a non-member gets `null`).
- **Not a Decide task** unless the test shows a non-member can read.

### A5. A sub-agent or optimizer read that trusts its caller

- **Where:** `apps/web/app/(app)/agents/[agentId]/page.tsx`, about line
  151: `isOwner ? latestOptimization(access.ownerSubject, agentId) : …`.
- **Reported:** the old comment said a person the bot is shared with "gets
  null from the read itself". They do not: the null comes from the page's
  `isOwner` test. `latestOptimization` returns the report to anyone who
  calls it with the owner's subject.
- **Check:** list every caller of `latestOptimization` (`grep -rn`). Each
  one must pass a subject it has already checked is the viewer's own.
- **If every caller checks:** not a bug. Leave the code; make sure the
  comment at the call says the check is the caller's.
- **If one does not:** stop and report which.

## Part B: wrong results

### B1. The Jira sprint link names the wrong project

- **Where:** `apps/web/lib/mcp-tools/common.ts`, `sprintUrl` (about line
  327). Its one caller is `apps/web/lib/mcp-tools/jira/sprints.ts`, about
  line 173.
- **Checked:** the function returns
  `` `${siteUrl}/software/projects/SCRUM/boards/${boardId}` `` with the
  project key `SCRUM` written in.
- **Check:** what does the caller know at that point? It has `boardId`. Is
  the board's project key in the Jira answer it already holds? If not, is
  there a Jira board link that needs no project key?
- **Fix:** pass the real project key in, or build a link that does not
  need one. Do not add a second Jira request only for the link unless
  there is no other way; if that is the only way, stop and ask.
- **Test:** `apps/web/lib/mcp-tools/jira/sprints.test.ts` mocks
  `sprintUrl`, so test the function itself in the test file for
  `common.ts`: a board in project `ABC` gets a link with `ABC` in it, or
  with no project key at all.
- **Changelog:** yes.

### B2. `{{x}}` inside a Confluence code block is rewritten

- **Where:** `packages/connector-atlassian/src/wiki.ts`, the last line of
  the conversion function (about line 76):
  `lines.join('\n').replace(MONOSPACE, …)`.
- **Reported:** lines inside `{code}` and `{noformat}` are meant to be
  literal, but the monospace replace runs over the joined text afterwards,
  so `{{x}}` inside a code block becomes `` `x` ``.
- **Check:** write the test first: wiki text with a `{code}` block that
  contains `{{x}}`. Expect `{{x}}` unchanged in the output.
- **Fix:** apply the monospace replace per line, only to lines outside a
  code block, where the other inline rules are applied.
- **Test:** the test file beside `wiki.ts`. Keep the existing tests green.
- **Changelog:** yes.

### B3. A force-halt reads like any other halt

- **Where:** `apps/web/lib/agents/force-halt.ts`, `HALTED_ERROR` (about
  line 46).
- **Reported:** the old header promised a halt is "always recorded as an
  admin action in the run's error text". The text is fixed and names
  nobody; only `errorKind: 'force_halted'` and `bySubject` tell it apart.
- **This is a Decide task in a small way:** either the error kind is
  enough (nothing to do; the comment is already corrected), or the owner
  wants the text to say an admin halted it. Ask; do not change the text
  unasked, since people read it.

### B4. Which language-server messages reach the editor

- **Where:** `apps/worker-sandbox/src/lsp-sessions.ts`, `fromServer`
  (about line 609).
- **Reported:** the old comment said progress, log and telemetry noise is
  dropped. Only `telemetry/event` and `$/logTrace` are dropped;
  `$/progress` and `window/logMessage` are relayed.
- **Check:** does the editor (`apps/web`, the code pane's language client)
  handle `$/progress` and `window/logMessage`, or ignore them?
- **If it handles them:** nothing to do; the comment is already corrected.
- **If it ignores them:** report it. Dropping them is a small saving, not
  a bug; the owner decides.

### B5. Two tests that describe something they do not test

Comment-only reports, each with a real gap behind it. For each: read the
test, confirm the gap, and add the missing test. No product code changes.

- `apps/web/lib/chat/widget-state-tools.db.test.ts` (about line 251): the
  comment claimed to cover the card's decision landing between the tool's
  read and its write. The test records the decision before the tool runs,
  so the between-read-and-write branch in `widget-state-tools.ts` is not
  covered. Add a test for that branch if it can be reached with a fake
  store (`fakeDataStore`, `@renkei/db/testing`); if it cannot, say so.
- `apps/web/lib/agents/run-cancellation.test.ts`: the header said "only a
  waiting run gets woken"; `requestRunCancellation` also wakes a `queued`
  run whose `cancelQueued` lost the race. Add a test for the queued case.

## Part C: tests that fail only under load

Both pass alone and failed once each when every package's tests ran side
by side on a small machine. Neither was caused by the comment review.

### C1. A write to a language server that has just exited

- **Where:** `apps/worker-sandbox/src/lsp-sessions.ts`, `writeServer`
  (about lines 569 to 580). Failing test:
  `apps/worker-sandbox/src/lsp-sessions.test.ts`, "reports a server that
  dies, at open and after", with `write EPIPE`.
- **Checked:** the write is inside `try`/`catch`, and the function tests
  `stdin.writable` first. Neither helps: when the child has exited between
  the test and the write, Node reports `EPIPE` later, as an `'error'`
  event on the `stdin` stream. A `catch` cannot see that, and a stream
  with no `'error'` listener throws it as an uncaught exception.
- **Check:** `grep -n "stdin" apps/worker-sandbox/src/lsp-sessions.ts`.
  Confirm there is no `child.stdin.on('error', …)` (there is a
  `child.on('error', …)` near line 467, which is a different event).
- **Fix:** where the child is started, add an `'error'` listener on
  `child.stdin` that treats the error as the server having gone (the same
  path the `exit` handler takes; do not log it as a failure of its own if
  the exit is already reported).
- **Test:** make the existing test deterministic rather than adding a
  timing-dependent one: a fake child whose `stdin` emits `'error'` with
  code `EPIPE` after a write, and assert the session reports the server as
  exited and nothing throws.
- **Done when:** the test file passes 20 times in a row
  (`for i in $(seq 20); do npx jest src/lsp-sessions.test.ts || break; done`).
- **Changelog:** yes (a worker no longer crashes when a language server
  dies mid-write).

### C2. A file-transfer test that runs out of its five seconds

- **Where:** `apps/worker/src/handlers/file-transfers.test.ts`, "stops
  when the slice is up, queues the next and carries on from there" (about
  line 195), and three neighbours in the same `describe` on a slower run.
- **Reported:** "Exceeded timeout of 5000 ms". The test builds
  `2 * TRANSFER_PIECE_BYTES + 5` random bytes and encrypts them.
- **Check:** time the test alone (`npx jest src/handlers/file-transfers.test.ts --verbose`)
  and note how long each case takes. Find what is slow: the random bytes,
  the encryption, or a wait.
- **Fix, in this order of preference:** (1) if the handler takes the piece
  size as a parameter or can without changing product behaviour, use a
  small piece size in the test; (2) otherwise give this `describe` a
  longer timeout with a `why:` comment saying what is slow. Do not change
  `TRANSFER_PIECE_BYTES` itself.
- **Done when:** the whole suite (`pnpm test` from the root) passes with
  the file in it.
- **Changelog:** none (tests only; put `Changelog: none` in the commit
  message).

## Part D: smaller things, one change each

- **D1. Local `record()` guards in the Salesforce connector.**
  `packages/connector-salesforce/src/metadata.ts` (about line 111),
  `orgs.ts` (about line 84) and `reports.ts` (about line 13) each define
  their own. `AGENTS.md` says narrowing an unknown uses `@renkei/guards`.
  Check what each returns for null, an array and a string, and compare
  with `asRecord` and `recordOrNull`. Replace only where the behaviour is
  identical; where it differs, report the difference and leave it. Run
  `packages/guards/src/no-copies.test.ts` afterwards.
- **D2. Comments that sit on the wrong declaration.** Comment-only moves:
  - `apps/web/lib/chat/turn-runner.ts`: the comment about `raceTimeout`
    sits above `class LocalToolTimeout`, about 20 lines before the
    function. Move it to the function.
  - `apps/web/lib/chat/request-builder.ts`: the `CODE_BRIEF` comment sits
    above `PR_WATCH_BRIEF`. Move it to `CODE_BRIEF`.
  - `apps/web/lib/chat/sheet-preview.ts`: the comment for
    `assertWorkbookWithinBudget` sits above `declaredSizes`. Move it.
    After each: `COMMENT_REVIEW_BASE=HEAD node scripts/audit/comment-review.mjs verify <file>`
    must report 0 files whose code differs.
- **D3. A claim nothing in the repository backs.**
  `apps/web/lib/chat/sheet-preview.ts` has a `vendor:` comment saying the
  zip's declared entry sizes are checked while inflating. Nothing in that
  file does it; it relies on the zip library under `exceljs`. Find the
  library and version in `pnpm-lock.yaml`, read its source in
  `node_modules`, and either confirm (name the library and function in the
  comment) or report that it is not checked. If it is not checked, stop:
  that is a size limit a crafted file could get around, and the fix is the
  owner's to plan.
- **D4. Two comments in one file that disagree.**
  `apps/web/lib/mcp-tools/previews/card.ts`: the header says a card with
  no current state shows "the key, the id, the name it was given"; the
  `Names` comment says an id is never wording for a person. Read what the
  card code does and correct whichever comment is wrong.

## Part E: the rest of the list

About 450 entries in `docs/comment-review-contradictions.md` are not named
above. Most are references to files that moved or no longer exist, and the
comment has already been corrected. They still need one read each, because
the 20 above were pulled out by a keyword search and not by a reading.

Split the file by its `## ` headings into batches of about 30 entries. For
each entry, a worker opens the file and puts the entry in exactly one of:

- **stale** — the comment was out of date and is now right or gone.
  Nothing to do.
- **comment wrong** — the comment as it stands today is still wrong. Fix
  the comment only.
- **test gap** — a test says it covers something it does not. Write up as
  in B5; do not write the test in this pass.
- **code suspect** — the code may be wrong. Write up as in Part B: where,
  what was reported, what you checked. Do not fix it in this pass.

A worker in this part changes comments only, and runs
`COMMENT_REVIEW_BASE=HEAD node scripts/audit/comment-review.mjs verify`
before reporting; it must say 0 files whose code differs. The "code
suspect" and "test gap" entries from all batches are collected into a new
Part F of this file, and each then gets a task of its own.

The first entry in the list and a few others are notes about the review's
own checking tool, not about the code. Mark them **stale**.

## Order

1. Part A, the Check steps only, all five. Bring the findings to the owner.
2. C1, B1, B2: confirmed or nearly so, small, and each has a clear test.
3. C2, B5, Part D.
4. Part E, in parallel batches.
5. The Decide tasks, once decided.
