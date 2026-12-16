# Comments that disagreed with their code

Found during the comment review of December 2026: places where a comment said
the code does or guarantees something the reviewers could not find in the code.
Nothing here is verified, and no code was changed for any of it. Where the
comment was simply stale it has already been corrected or deleted; an entry is
worth a look when the comment described a rule (who may see or do something)
that the code does not enforce.

Line numbers are from before the review and will have moved.

471 entries, by file.

## `(note, not a contradiction) scripts/audit/comment-review.mjs verify`

- - Said: verify reports 0 files whose code differs only if a deleted own-line comment that sat between two statements or members leaves a blank line behind (prettier keeps the whitespace-only line in the HEAD side of the comparison).
  - Does: Plain deletion of such comments made 9 of the 17 files report CODE CHANGED. I inserted a blank line where each such comment stood (28 places, e.g. inside KernelInput and ExecuteOutcome in kernel-sessions.ts, and between test steps in the *.test.ts files) to make verify pass. These stray blank lines are whitespace only and can be removed centrally if the verifier is relaxed. Also: two comments in previews.ts end with `// codeql[...]` suppression lines; those lines were kept verbatim as the last line of their run.

## `apps/web/app/(app)/admin/ci-blocks/block-editor.model.ts`

- **Line 431.**
  - Said: Old comment on canSave: "Save draft: a name and a kind are enough; the definition may be half-finished."
  - Does: canSave never looks at the kind. It requires a non-empty name and, for a block not yet saved, a key matching /^[a-z][a-z0-9-]{1,79}$/ (plus not busy, not loading, dirty). The false "name and a kind are enough" claim was removed; the comment now only says a draft saves with its definition half-finished.

## `apps/web/app/(app)/admin/ci-targets/workspace-webhook.model.ts`

- **Line 7.**
  - Said: Not a contradiction, a verifier note: five field comments I would have deleted as plain 'what' (open, busy, error, EventRow.use here; AccountCard.how in targets-page.model.ts) were kept under invariant: instead.
  - Does: comment-review.mjs verify reports CODE CHANGED when a comment between interface members is deleted beside members whose comments stay: stripping the comment from HEAD leaves a blank line prettier preserves, while the edited file has none. Keeping them tagged was the only way to reach 0 differing without touching code layout; a reviewer may want to delete those five and fix the verifier.

## `apps/web/app/(app)/admin/connectors/forms/app-registration-form.model.test.ts`

- **Line 1.**
  - Said: Old header said these tests were also "the stored/setup switch of bitbucket-webhook-hint.spec.ts".
  - Does: apps/web/e2e/bitbucket-webhook-hint.spec.ts does not exist; the reference to it was dropped (stale file reference, not a code contradiction).

## `apps/web/app/(app)/admin/connectors/forms/onbase-admin-form.tsx`

- **Line 20.**
  - Said: The comment called this a separate connector from 'OnBase above'.
  - Does: OnBaseForm is in its own file (onbase-form.tsx), not above in this one; a stale location left over from when the forms shared a file. The word 'above' was dropped.

## `apps/web/app/(app)/admin/connectors/forms/salesforce-form.model.ts`

- **Line 175.**
  - Said: saveBody's comment said Save sends each type's own extras, including an admin connector's production switch (never on for a sandbox).
  - Does: saveBody sends nothing extra for an admin connector (the isAdminKind branch spreads an empty object); only a CRM connector's excludedObjects, excludedFields and hideRestricted are added. No production field exists in the body. The false claim was removed from the comment; the code is untouched.

## `apps/web/app/(app)/admin/file-shares/page.tsx`

- **Line 6.**
  - Said: Each share is a host plus a service credential plus a per-user ACL; each row links to a management page for origin, credentials, who may see it and path rules; Renkei is the ACL authority and nobody sees a share without a grant.
  - Does: The share's management page ([shareId]/page.tsx, share-config-form.tsx) holds connection details only, with no credential and no access management: every person connects the share with their own account on the connectors page and the file server decides what that account may do (app/api/admin/file-shares/route.ts says the same). Comment deleted. The page's visible copy in the same file (lines 21-25: 'with a service credential you manage here. Access is granted per person inside Renkei ... can be narrowed to specific folders on each share's page') makes the same stale claim; it is code, so left untouched.

## `apps/web/app/(app)/admin/mcp/server-manager.tsx`

- **Line 3.**
  - Said: "Check" runs discovery through the delegate and reports what it found, without anyone's token.
  - Does: The check route (app/api/admin/mcp-servers/[serverId]/check/route.ts) runs discovery and then lists the server's tools with the credential people would reach it on: the organization's token, key, sign-in or client credentials, or the checking admin's own connection for a per-person server. The model beside it (server-manager.model.ts) also says a check reports whether the credential works. The 'without anyone's token' sentence was deleted.

## `apps/web/app/(app)/admin/settings/settings-form.model.ts`

- **Line 179.**
  - Said: toMb: 'A whole-MB figure as the byte count stored' (MB in, bytes out).
  - Does: toMb(bytes) returns Math.round(bytes / MB): bytes in, whole-MB figure out. The opposite direction is mbToBytes. Comment deleted.
- **Line 184.**
  - Said: gbToBytes: 'What a typed GB or MB figure stores.'
  - Does: gbToBytes multiplies by GB only; MB figures go through the separate mbToBytes below it. Comment deleted.

## `apps/web/app/(app)/admin/settings/settings-form.tsx`

- **Line 159.**
  - Said: The form holds every value whichever parts it shows, 'and Save sends them all, so a page saves what it shows and leaves the rest as it was read'.
  - Does: save() PUTs saveRequest(state), which is changedFields(state.saved, state.values): only the fields that changed are sent (settings-form.model.ts says so itself, to avoid overwriting another operator's concurrent save). The false sentence was removed.

## `apps/web/app/(app)/admin/space-templates/space-template-forms.tsx`

- **Line 3.**
  - Said: Rows are seeded by migration '114-code-space-templates'.
  - Does: No such migration file exists; migration 114 is 114-coach-mark-progress.ts (the nearest by name is 115-code-project-templates.ts). The file name was dropped from the comment.

## `apps/web/app/(app)/agents/[agentId]/knowledge-panel.tsx`

- **Line 3.**
  - Said: The owner curates the knowledge notes here.
  - Does: Weaker case, not verified end to end: page.tsx:315 draws <KnowledgePanel agentId={agentId} /> for every viewer with no isOwner check or canEdit prop, so the create, edit and delete controls are drawn for a shared colleague too. Whether the notes API refuses them was not checked. The sentence was dropped in the rewrite.

## `apps/web/app/(app)/agents/[agentId]/memory-panel.tsx`

- **Line 7.**
  - Said: Ownership is the page's concern: the overview page only renders for the owner (getAgent is subject-scoped), so this component just reads.
  - Does: page.tsx renders for non-owners too (isOwner = access.viewerIsOwner can be false, and many sections take canEdit={isOwner}), and <MemoryPanel agentId={agentId} /> at page.tsx:322 sits outside any isOwner check. MemoryPanel opens the memory with the owner's key (readAgentMemoryView uses slice.ownerSubject) without checking the viewer, so a colleague the bot is shared with appears to be shown the bot's memory, and the Clear button. The false claim was deleted from the comment; the code is untouched and worth a security look.

## `apps/web/app/(app)/agents/[agentId]/page.tsx`

- **Line 171.**
  - Said: The optimizer's latest report is the owner's only; "a grantee gets null from the read itself".
  - Does: The read is never made for a grantee: the null comes from the ternary `isOwner ? latestOptimization(access.ownerSubject, agentId) : Promise.resolve(null)`. latestOptimization itself takes the owner's subject and would return the report to anyone who called it with it. The false clause was removed; the comment now says only that the report is the owner's and a grantee gets no panel.

## `apps/web/app/(app)/agents/[agentId]/runs/[runId]/resume-button.tsx`

- **Line 3.**
  - Said: Resume "sits beside 'Run again with current instructions'", and contrasts the two buttons.
  - Does: No such button exists: the string appears nowhere else in apps/web, run-live.tsx renders only ResumeButton for a failed run, and its own header says there is no "do it again". The rerun comparison was removed; the reasons for the note field and for staying on the run's page were kept.

## `apps/web/app/(app)/agents/builder/agent-builder.model.ts`

- **Line 155.**
  - Said: Doc comment directly above the BuilderStart interface (stacked on a second doc comment): "A new agent starts from the section skeleton with the describe box open."
  - Does: It sits on the BuilderStart interface, which only holds `existing` and `organization`; the behaviour it describes is in initBuilder further down (instructionsSkeleton(), proseOpen: !existing). Orphaned comment, deleted.

## `apps/web/app/(app)/agents/builder/trigger-editor.tsx`

- **Line 126.**
  - Said: Doc comment on the `trigger` prop of TriggerEditor: "For the filter pickers, which list the caller's own spaces and people."
  - Does: The prop under it is `trigger: BuilderTrigger`, the trigger being edited; no prop of TriggerEditor carries spaces or people. The comment looks left over from a removed prop. Deleted.

## `apps/web/app/(app)/batch-jobs/batch-status.tsx`

- **Line 47.**
  - Said: The default branch of statusTone is for "queued, pending, canceled".
  - Does: `skipped` (a status with its own label in STATUS_LABELS) also has no case and falls to the same default neutral tone, so the list is incomplete. Kept as written with an invariant tag; not corrected because the code does not say whether skipped is meant to be neutral.

## `apps/web/app/(app)/chat/_components/artifacts-index.tsx`

- **Line 226.**
  - Said: 'Selects a file and turns to the page it is on.' as the doc comment directly above the transferTick state.
  - Does: The line under it is `const [transferTick, setTransferTick] = useState(0)`, a counter of background copies; the description belongs to `reveal`, declared two lines further down. Misplaced comment deleted.

## `apps/web/app/(app)/chat/_components/background-activity.model.ts`

- **Line 25.**
  - Said: BACKGROUND_POLL_MS is how often the page asks again 'while there is something to show or a reply is under way'.
  - Does: shouldPoll() in the same file polls only while a sub-agent is running or the chat is asleep; a failure alone or a watch alone (both 'something to show') does not poll, and nothing polls because a reply is under way. Comment deleted.

## `apps/web/app/(app)/chat/_components/chat-nav.tsx`

- **Line 15.**
  - Said: Header: "Search lives in the top bar (omni-search.tsx)".
  - Does: There is no omni-search.tsx in chat/_components (not searched for elsewhere in the repo). The sentence only said what, so it was deleted with the rest of the header's description.

## `apps/web/app/(app)/chat/_components/chat-thread.model.ts`

- **Line 167.**
  - Said: JSDoc "Whether a refused Send was refused for a running turn..." sat above refusedForMachineOffline (stacked on that function's own JSDoc).
  - Does: refusedForMachineOffline checks code 'machine-offline'; the described function is refusedForRunningTurn, defined just below with no comment. The reason was moved above refusedForRunningTurn.
- **Line 294.**
  - Said: resumeCommand's comment cites "resume-code.ts" as if beside this file.
  - Does: The module is lib/code/local/resume-code.ts (imported as '@/lib/code/local/resume-code'). The comment only said what, so it was deleted.
- **Line 320.**
  - Said: JSDoc "What a Send asks the server for (the client adds the browser's time zone)" sat above answerLost.
  - Does: answerLost only classifies an HTTP status; the description belongs to turnRequest, about 25 lines further down. It only said what, so it was deleted.

## `apps/web/app/(app)/chat/_components/chat-thread.tsx`

- **Line 816.**
  - Said: JSDoc "Force a compaction pass: /compact ... rides the same turn machinery as a reply" sat directly above `lostSend` and `sendIdOfRequest`.
  - Does: It describes forceCompact, which is defined about 20 lines further down with no comment. Its reason (an optimistic compaction_progress event stands in for the prompt row) was moved above forceCompact.
- **Line 859.**
  - Said: "The last queue id drawn" on a ref named `nextQueueId`.
  - Does: The ref is initialised with lastQueueId(...), so it holds the last id drawn, not the next: the name misleads, the comment is right. Kept as an invariant; the name was not touched.
- **Line 861.**
  - Said: A refused Send is held in the queue "under `queuedAs`" when it came out of the queue.
  - Does: send() has no `queuedAs`; the parameter is `queued?: { id, sendId }`. The stale name was replaced with "its queue id".
- **Line 919.**
  - Said: JSDoc "this effect drains the next one on its own" sat above the `savedQueue` ref.
  - Does: The code under it is a ref and the queue-saving logic; the draining effect is about 50 lines further down. Only the reason for per-item ids was kept, in place.
- **Line 1104.**
  - Said: After a 409 (answered elsewhere already), "the next stream event or snapshot removes the card on its own".
  - Does: The code dispatches tool_permission_decided itself on a non-locked 409, clearing the card at once without waiting for the stream. That clause was dropped.
- **Line 1274.**
  - Said: BranchPickerModal is "the overflow menu's mobile picker", and the branch override matches "what the inline dropdown does for itself in place".
  - Does: The modal is the only branch picker this component renders, at every width; there is no inline dropdown here. Those two clauses were dropped, the rest kept.
- **Line 1318.**
  - Said: The title bar has its own inline branch switcher "below" that hides under `lg`, so the overflow menu's "Switch branch" is its only path on a narrow screen.
  - Does: No inline switcher is rendered anywhere in this file; only BranchPickerModal, opened from the overflow menu. Another comment in the same file (on ChatTitle's props) says "No inline switcher here". The false comment was deleted.

## `apps/web/app/(app)/chat/_components/composer.model.ts`

- **Line 408.**
  - Said: Doc comment directly above dropShown(): 'Files are waiting for the person to say where they go.'
  - Does: dropShown() returns state.dragDepth > 0 (files held over the window). The sentence describes placing(), the next function, which had no comment. Misplaced comment; deleted.

## `apps/web/app/(app)/chat/_components/markdown.tsx`

- **Line 215.**
  - Said: Doc comment directly above function MarkdownImage: 'Module-level, not inline: a components object rebuilt on every render gives React a new pre component type each time...'
  - Does: MarkdownImage is a component, not the components object; the claim is true of MARKDOWN_COMPONENTS, declared about 60 lines further down. Moved there with a why: tag rather than deleted.

## `apps/web/app/(app)/chat/_components/message-list.model.ts`

- **Line 379.**
  - Said: toolIconFor: memory tools get the bookmark, recalling another chat the history glyph, "everything else the plain wrench"
  - Does: Also gives icons of their own to chat_compact, task_complete, chat rename, every git tool, code_write_file/code_edit_file, code_run, sub-agent tools, other code_ tools and the image tool; only the remainder gets 'tool'. The "everything else" claim was removed, the reason kept.
- **Line 423.**
  - Said: thinkingWord: "no seed reads 'Thinking'"
  - Does: Returns THINKING_WORDS[hash % length], and 'Thinking' is index 0; the empty seed (hash 0, which workFoldView passes as `context.seed ?? ''`) and any seed hashing to a multiple of 8 read "Thinking". False claim removed from the comment.
- **Line 453.**
  - Said: workFoldView: a finished run reads "Thought · 3 tool calls · 2s model, 1s tools"
  - Does: Builds the timing as `${modelMs} thinking` and `${toolMs} in tools`, so the line reads "Thought · 3 tool calls · 2s thinking, 1s in tools". Stale example removed.

## `apps/web/app/(app)/chat/_components/message-list.tsx`

- **Line 1141.**
  - Said: A doc comment describing auto mode's nudge note ("Auto mode's word to carry on, between two replies ... reads as a note in the margin")
  - Does: It sat directly above PersonNote's own doc comment with no component of its own under it: PersonNote renders the person's code-pane notes (save, commit, push), not the nudge. Orphaned comment deleted.

## `apps/web/app/(app)/chat/_components/mockup-frame.ts`

- **Line 34.**
  - Said: "How short and how tall a frame may be made to fit its document." (doc comment on parseFrameMessage)
  - Does: parseFrameMessage parses a postMessage payload into a FrameMessage and clamps nothing; the height limits are clampFrameHeight's in lib/mockups/message. An orphaned comment left over from moved constants; deleted.

## `apps/web/app/(app)/chat/_components/mockup-viewer.tsx`

- **Line 189.**
  - Said: Not a comment contradiction: a note on the verify step. Deleting a comment that sat directly between two code lines makes comment-review.mjs verify report CODE CHANGED, because the verifier's comment-stripped HEAD copy keeps a blank line there.
  - Does: To get 0 differing, I left one blank line where such a comment was deleted, in six places: mockup-viewer.tsx (before the second useLayoutEffect), model-select.model.ts (before MENU_GAP), overflow-menu.tsx (before `danger`), prompt-picker.model.ts (before `hidden`), space-chats.tsx (before SpaceTokenUsage), space-model.model.ts (before `saved`). No tokens changed.

## `apps/web/app/(app)/chat/_components/model-select.model.test.ts`

- **Line 1.**
  - Said: The header named a browser spec, model-select.spec.ts, as keeping the phone-fit, inner-scroll and searched-pick checks.
  - Does: There is no apps/web/e2e/model-select.spec.ts in the checkout. The header was a what-comment and is deleted; I did not search for where those checks live now.

## `apps/web/app/(app)/chat/_components/share-modal.tsx`

- **Line 3.**
  - Said: The header called it one sharing dialog for chats, spaces and prompt libraries.
  - Does: Its model (share-modal.model.ts) also handles artifacts as a ResourceKind (hasRoles: chats and artifacts carry no role). The stale list is deleted; only the security reason for having no publish-to-organization is kept.

## `apps/web/app/(app)/chat/_components/tools-dialog.tsx`

- **Line 70.**
  - Said: On the `selected` prop: "null = the core set."
  - Does: null means nothing is chosen on the chat; the boxes then fall back through the space's toolset, else the person's saved default for the kind, else the built-in set (core for a chat, the code default for code), plus any locked connectors (tools-dialog.model.ts fallbackTools/effectiveTools). The core set is only the last tier, and only for kind 'chat'. Comment deleted.

## `apps/web/app/(app)/chat/new/page.tsx`

- **Line 17.**
  - Said: `?agent=` opens the new chat with its first message addressed to that agent.
  - Does: True only outside code spaces: with space.kind === 'code' the agent parameter is dropped from the redirect. Minor omission rather than a false claim. Comment deleted as a restatement.
- **Line 21.**
  - Said: In a code space the new chat becomes the space's active chat (lib/code/active-chat.ts); while the previous chat is still replying no new one may start, and this page sends the person to the chat that is busy.
  - Does: The page never looks for a busy previous chat and never redirects to one: it always calls createChat and redirects to the new chat. createChat (apps/web/lib/chat/store.ts) has no such check either, and lib/code/active-chat.ts does not exist. The paragraph was deleted; the code was left alone.
- **Line 58.**
  - Said: A code space's chat starts in auto mode, in a worktree of its own.
  - Does: The page only passes autoMode: true for a code space; nothing here or in createChat sets up a worktree. Not necessarily false (a worktree may be made elsewhere), but unsupported by the code under it. Comment deleted as a restatement.

## `apps/web/app/(app)/code/_components/environments-page.model.ts`

- **Line 489.**
  - Said: historyRows returns the picked environment's deployments, newest first.
  - Does: The function only filters and maps state.data.history; it does not sort. The order is whatever the server sent, so 'newest first' holds only if the route answers in that order. Kept as 'invariant: newest first.'; not verified against the route.

## `apps/web/app/(app)/code/_components/local-files.tsx`

- **Line 74.**
  - Said: The hook's state is drawn by the space page's Files tab and by a local chat's Files pane in local-files-pane.tsx.
  - Does: No file local-files-pane.tsx exists in apps/web/app/(app)/code/_components/ (stale file reference). The reference was dropped from the rewritten comment; the rest of the sentence was kept.

## `apps/web/app/(app)/code/_components/pipeline-builder.model.ts`

- **Line 591.**
  - Said: StepCard.own: "A block of the space's own (the assistant wrote it)."
  - Does: A block of the space's own is also made by the person without the assistant: the reducer's `addCustomStep` action adds a `custom-step` block to spec.blocks, and `editOwnBlock` changes it by hand. The comment was deleted.

## `apps/web/app/(app)/code/_components/pipeline-builder.tsx`

- **Line 921.**
  - Said: OwnBlocks: "The blocks the assistant wrote for this space, and making one reusable (operators)."
  - Does: The component lists every block in spec.blocks (ownBlocks(state)), which includes custom steps the person wrote with `addCustomStep`, not only the assistant's. The comment was deleted.

## `apps/web/app/(app)/connectors/connect-offers.model.ts`

- **Line 1.**
  - Said: The header pointed to connector-benefits.ts as where each offer's sentence comes from.
  - Does: No connector-benefits.ts exists beside the file in apps/web/app/(app)/connectors/ (I did not search elsewhere). The reference is removed.

## `apps/web/app/(app)/connectors/disconnect-control.tsx`

- **Line 3.**
  - Said: The header said the control "was six near-identical copies" and then named eight cards (Jira, JSM, Confluence, Bitbucket, Zoom, GitHub, Microsoft, WebEx).
  - Does: The comment disagrees with itself, not with the code. I kept the eight names and dropped the count.
- **Line 33.**
  - Said: Not a contradiction: a note on the verify tool. comment-review.mjs verify reports CODE CHANGED when a comment standing alone between two members or statements is deleted with its line, because the HEAD side keeps a blank line there after stripping comments.
  - Does: To get verify to 0 I left one blank line where such a comment was deleted, 10 places in 5 files: variables-editor.model.ts, variables-editor.tsx, connect-offers.model.ts, connector-shell.tsx, disconnect-control.tsx. The script's own apply/delete would hit the same thing, so other batches may too.

## `apps/web/app/(app)/connectors/mcp-server-card.model.ts`

- **Line 81.**
  - Said: On a refresh answer: 'whatever it signs people in with, they are connected now'.
  - Does: The 'refreshed' case sets connected to true only when authMode is 'oauth'; for 'org' and 'none' servers it leaves state.server.connected as it was. The comment was rewritten to say only that a server that signs people in is connected now.

## `apps/web/app/(app)/home.model.ts`

- **Line 172.**
  - Said: "How many of the waiting cards Home names before it says 'and more'" stood directly above suggestionsShown's doc comment.
  - Does: It describes WAITING_SHOWN, which is declared 15 lines further down after suggestionsShown; the stray comment was attached to the wrong declaration. Deleted.
- **Line 219.**
  - Said: While one is being written the page reads again every few seconds (shouldPoll); and at 239, a fresh one may be asked for when the briefing is on, none is being written, and the last was not within the hour (canRefresh).
  - Does: Both also require !state.leaving: polling and refresh stop once a send is on its way. Both comments were what-comments and were deleted.

## `apps/web/app/(app)/home/page.tsx`

- **Line 3.**
  - Said: `/{slug}/home` moved to `/{slug}`; the tenant root IS the feed.
  - Does: The page sits at (app)/home and redirects to `/` plus the query string; there is no slug segment in the route or the redirect. The slug sentence was deleted; the reason the redirect stays (old links in the wild, query string rides along) is kept as why:.

## `apps/web/app/(app)/knowledge/actions.ts`

- **Line 45.**
  - Said: `tenantId` arriving from the client is safe because the session cookie is per-tenant: it only names which cookie to read.
  - Does: searchMyKnowledge(query, k, filters) takes no tenantId at all; the session comes from getSessionFromCookies() with no argument. The claim was deleted; the 'reachable by direct POST, session resolved on every call' part is kept as security:.

## `apps/web/app/(app)/knowledge/source-options.ts`

- **Line 11.**
  - Said: No Outlook chip of any kind: mail, calendar and To Do are personal and are never indexed.
  - Does: Not contradicted in this file, but sibling files in the batch treat mail as indexed: search.model.ts PROVIDER has `microsoft: { label: 'Outlook' }`, content-blocks.ts says the knowledge store holds mail bodies, and detail-rows hides fromAddress/toAddresses/ccAddresses. Left as why: (plausible, not confirmed); worth an owner's look.

## `apps/web/app/(app)/layout.tsx`

- **Line 39.**
  - Said: generateMetadata overrides the root manifest with one scoped to this tenant, so the installed PWA lands back on `/[slug]`.
  - Does: It returns the fixed `{ manifest: '/api/manifest' }` with no slug in it; whether that route is tenant-scoped is decided elsewhere. Kept as a why, since the reason (not landing on the session-less "/") still stands, but the `/[slug]` wording may be stale.
- **Line 51.**
  - Said: The layout resolves the slug once and passes ids down through the nav; pages resolve it again for their own data.
  - Does: TenantLayout resolves no slug and passes no tenant ids to AppNav; it reads the session and per-subject data only. The claim was removed.

## `apps/web/app/(app)/logs/actions.ts`

- **Line 13.**
  - Said: LogScope.accountId: the Jira account the logs are narrowed to, or null for tenant-wide.
  - Does: For a non-operator with no Jira grant, scope.accountId is also null while the query is narrowed to their subject, so null is tenant-wide only for an operator. Rewritten to say that.
- **Line 42.**
  - Said: `tenantId` arriving from the client is safe because the session cookie is per-tenant: it only names which cookie to read.
  - Does: searchLogs(search: LogSearch) takes no tenantId, and LogSearch has no such field; the session is read with getSessionFromCookies() alone. The claim was removed.
- **Line 76.**
  - Said: Everyone else is pinned to their own account, and without a grant there is no account to pin to; falling through would widen the query to the entire tenant (implying a caller without a grant is turned away at this point).
  - Does: There is no return for a missing grant. A non-operator with no Jira grant continues with accountId null and is scoped by owner = { accountId: null, subject }, so they see the lines written under their own subject (the comment a few lines below and actions.test.ts say so). The false half was removed. Whether { accountId: null, subject } really narrows to the subject is decided in buildLogQueryOptions, which I did not read.

## `apps/web/app/(app)/nav.tsx`

- **Line 154.**
  - Said: The drawer closes on navigation, on Escape, and traps initial focus.
  - Does: It closes on navigation and Escape and calls drawerRef.current?.focus() once on open; nothing traps focus inside the drawer. Rewritten to say only that the drawer takes focus when it opens.

## `apps/web/app/(app)/notifications/page.tsx`

- **Line 14.**
  - Said: The header said the rows render through the client component notifications-list because the feed is interactive: 'selection, swipe-to-delete, per-card menus'.
  - Does: notifications-list.tsx has no swipe-to-delete: its own header says swipe and long-press were removed because touch handlers fought scrolling, and every action is a click (menu, selection mode, confirm dialog). The false sentence was deleted with the rewrite.
- **Line 14.**
  - Said: The header called the page 'a server component reading the database directly'.
  - Does: The page reads through getDataStore() (actionableItems.listVisible, notifications.list/countUnread), not the database directly. Rewritten as 'reading the store'.

## `apps/web/app/(app)/preferences/preferences-form.tsx`

- **Line 49.**
  - Said: The file header said the App column survives per act ("What survives per-act is the App column"), with only Outlook and WebEx stepping back to the category.
  - Does: Nothing in the form or its model is per act. The App channel is chosen per category like the other two (`prefs.acts[connector][category]` is an `{app, email, webex}` triple; `categoryChannel` and `wholeConnector` are the only actions). The claim was dropped from the rewritten header; code untouched.

## `apps/web/app/(app)/question-actions.model.ts`

- **Line 133.**
  - Said: A batch question (q1, q2, ...) reads as a numbered question: "1.".
  - Does: questionNumber returns the bare digits ("1") from /^q(\d+)$/, with no dot; any dot is added by the caller. Rewritten as an example giving "1".

## `apps/web/app/(app)/utilization/window.ts`

- **Line 1.**
  - Said: The same split is made by the person page (trend-window.ts).
  - Does: No trend-window.ts exists anywhere in the repository. Reference removed.

## `apps/web/app/api/account/export/route.test.ts`

- **Line 1.**
  - Said: The test runs 'on the memory store'.
  - Does: The file calls useTestDataStore() from @renkei/db/testing, i.e. a Postgres test database; there is no memory store. Comment deleted.

## `apps/web/app/api/admin/llm-models/available/route.ts`

- **Line 1.**
  - Said: Header said that with `modelConfigId` the provider/baseUrl/apiVersion still come from the request body, and that lending a stored key to an operator-supplied base URL is fine (not an escalation).
  - Does: When a stored key is lent, the code uses the row's stored base URL (`storedBaseUrl !== undefined ? storedBaseUrl : payload.baseUrl`), so a base URL typed into the request is ignored; the inline comment at the old line 84 says exactly that. The false header claims were removed; the inline comment is kept as `security:`. Whether provider and apiVersion still come from the body was not verified, so that sentence was dropped too.

## `apps/web/app/api/admin/llm-models/test/route.ts`

- **Line 1.**
  - Said: Header said the chat completion is sent from the unsaved draft's provider/model/baseUrl/apiKey.
  - Does: Same code as available/route.ts: when `modelConfigId` lends a stored key, the stored row's base URL is used instead of the draft's. The draft-baseUrl wording was dropped from the rewritten header.

## `apps/web/app/api/admin/org-settings/route.ts`

- **Line 65.**
  - Said: For logRetentionDays: "0 = keep forever; a year of logs is the typo guard on the other end."
  - Does: The bound is `logRetentionDays: [0, 3_650]`, a ceiling of ten years, not one. The comment now reads only `invariant: 0 = keep forever.`

## `apps/web/app/api/admin/phi-access/route.ts`

- **Line 1.**
  - Said: Header gave the route's address as `GET /api/admin/{slug}/phi-access?subject=...&limit=100&before=<ISO>`.
  - Does: The file is at app/api/admin/phi-access/route.ts, with no slug segment in its path. The address line was dropped from the rewritten header (not checked whether a rewrite elsewhere adds a slug).

## `apps/web/app/api/agents/[agentId]/describe/route.ts`

- **Line 1.**
  - Said: The header said the route 'uses background job execution with 5-minute timeout'.
  - Does: The route queues no job: it runs generateAgentDescription inside Next's `after()` in the same function invocation, bounded by `maxDuration = 300`. I removed the sentence; the 5-minute reasoning stays on `maxDuration`.

## `apps/web/app/api/agents/[agentId]/runs/[runId]/stream/route.ts`

- **Line 1.**
  - Said: The header said a Route Handler can run on the edge runtime by default, as the reason for `runtime = 'nodejs'`.
  - Does: The code only sets `export const runtime = 'nodejs'`. As far as I know Next.js route handlers default to the Node.js runtime, so the 'by default' claim looks false. I dropped that clause and kept the reason (a long-lived ReadableStream does not suit the edge runtime's short budget). Not checked against the Next docs in node_modules.

## `apps/web/app/api/chat/chats/[chatId]/move/route.ts`

- **Line 1.**
  - Said: Which of a code space's chats may continue is the space's own affair (lib/code/active-chat.ts)
  - Does: apps/web/lib/code/active-chat.ts does not exist. Only the dead file reference was dropped; the rule itself was kept. Not checked whether the rule still holds elsewhere, and apps/web/app/api/chat/chats/route.ts's header says any number of chats may be open at once in a code space.

## `apps/web/app/api/chat/chats/[chatId]/turns/[turnId]/stream/route.ts`

- **Line 90.**
  - Said: chat_presence is not behind the data store yet: the database is reached for here, lazily
  - Does: Calls pingChatPresence from @renkei/notifications, which goes through getDataStore().notifications.pingChatPresence (packages/notifications/src/presence.ts:24). The presence write is behind the data store and no database handle is reached for in the route. The false claim was removed; the comment now reads "why: a store without a database just skips the touch."

## `apps/web/app/api/chat/chats/[chatId]/widget/tool-call/route.ts`

- **Line 1.**
  - Said: "every other action a card's card could take" (wording slip, not a code contradiction)
  - Does: Reworded to "every other action a card could take on the chat's behalf".

## `apps/web/app/api/fileshares/[shareId]/connection/route.ts`

- **Line 1.**
  - Said: The file header said POST seals the credential under TOKEN_ENCRYPTION_KEY.
  - Does: The code seals it under the connecting person's own key through the delegate (delegateClient().sealForSubject(session.subject, ...)), as the comment further down the same file says; the worker opens it with openForSubject (packages/connector-fileshares/src/user-credentials.ts). The TOKEN_ENCRYPTION_KEY claim was removed from the header.

## `apps/web/app/api/keys/devices/[requestId]/route.ts`

- **Line 29.**
  - Said: On MAX_ATTEMPTS = 5: "Wrong codes a request survives; the next one denies it" (a request survives five wrong codes and the sixth denies it).
  - Does: checkCode denies when attempts >= MAX_ATTEMPTS, so the fifth wrong code denies the request and it survives only four. The file header ("the fifth denies") was right. The comment was rewritten to say the wrong code that brings a request to this many denies it.

## `apps/web/app/api/logs/search/route.ts`

- **Line 43.**
  - Said: "Verify tenant exists" (above the body parsing)
  - Does: Nothing verifies a tenant; the code under it only parses the request body. Comment deleted.
- **Line 53.**
  - Said: renkei-user can view only their own logs "(requires accountId)"
  - Does: No accountId is required: the account id is derived from the session's subject, and a supplied accountId is optional and only checked for equality. The "requires accountId" claim was dropped.

## `apps/web/app/api/mail-review/override/route.ts`

- **Line 1.**
  - Said: The row is re-read server-side by (tenantId, the caller's own identity, refId).
  - Does: No tenantId appears in the file; the row is re-read by the caller's identity and refId. The tenantId part was dropped.

## `apps/web/app/api/mcp/[transport]/route.ts`

- **Line 1.**
  - Said: The server is cached per (tenantId, accountId) and the cache persists for the lifetime of the Next.js process.
  - Does: The cache key is subject, token class, agent id, roles, allow-list hash, connector instances, sandbox scope, askedBy and surfaceVersion; lib/mcp-tools/handler-cache.ts evicts entries after a 30-minute TTL. The false claim was removed; only the reason for caching was kept.

## `apps/web/app/api/mcp/authorize/route.ts`

- **Line 15.**
  - Said: "Verify tenant exists"
  - Does: The code under it reads the session and answers 401 without one; no tenant is verified. That line was dropped, the sign-in reason kept.

## `apps/web/app/api/mcp/oauth/register/route.ts`

- **Line 80.**
  - Said: "Verify tenant exists" then "Generate client credentials"
  - Does: Only generates the client id and secret; no tenant check. Comment deleted.

## `apps/web/app/api/mcp/oauth/token/route.ts`

- **Line 55.**
  - Said: "Verify tenant exists" then "Parse request body"
  - Does: Only reads the content type and parses the body; no tenant check. Comment deleted.

## `apps/web/app/api/notifications/route.ts`

- **Line 1.**
  - Said: The query is keyed by `tenant_id` AND `session.subject`.
  - Does: The route passes only session.subject to the store; nothing named tenant appears in the file. The tenant_id part was dropped.

## `apps/web/app/api/oauth/callback/route.ts`

- **Line 406.**
  - Said: A pending row without a subject (from before per-user grants) is caught here and the user is sent back through a fresh sign-in with a 400 'Sign in again before connecting Jira'.
  - Does: This branch cannot be reached: the session check just above already rejects any row with no pendingSignIn.subject (`!session || !pendingSignIn.subject || session.subject !== pendingSignIn.subject`) with a 403 and consumes the state. The comment was kept as a tagged why; the dead branch is code and was left alone.

## `apps/web/app/api/preferences/route.ts`

- **Line 35.**
  - Said: PATCH "answers with all six documents as now stored"
  - Does: The file's own header listed ten independent documents (notifications, theme, voice, image, chatModel, codeModel, coachMarks, chatArchive, codeWatch, briefing); the route returns whatever patchPreferences gives as outcome.preferences. The stale count was deleted with the comment.

## `apps/web/app/api/watches/sharepoint.test.ts`

- **Line 11.**
  - Said: Refers to confluence/watches.ts as the place that resolves spaces to avoid silent watches.
  - Does: No apps/web/lib/confluence/watches.ts exists; the reference was dropped.

## `apps/web/app/api/webhooks/github/route.ts`

- **Line 14.**
  - Said: The Webhook secret is set to match the GitHub connector's own in admin/connectors/forms/github-form.tsx.
  - Does: That file does not exist at that path; the reference was dropped.

## `apps/web/app/api/webhooks/microsoft/[accountId]/route.ts`

- **Line 7.**
  - Said: The URL carries BOTH the tenant and the grant's account id (and, at line 72, that the subscriptions looked up are "this tenant's, this account's").
  - Does: The route's only path parameter is accountId and the subscription lookup is by account; there is no tenant in the URL. Rewritten to mention the account id only.

## `apps/web/app/api/webhooks/webhook-intake-order.test.ts`

- **Line 37.**
  - Said: Every route's context is a superset: a handler that destructures only `tenantId` accepts it, and the two per-account routes read both.
  - Does: RouteParams is `{ accountId: string }` only; there is no tenantId. Comment deleted.

## `apps/web/app/manifest.ts`

- **Line 15.**
  - Said: Every app page links a tenant-scoped manifest served by app/api/manifest/[slug]/route.ts, and landing on "/" skips the `/[slug]` layout.
  - Does: No app/api/manifest route file is tracked in the repository (app/(app)/layout.tsx's generateMetadata returns `/api/manifest`, with no [slug]); there is no `/[slug]` layout. The dead path was dropped from the comment, the reason kept. Worth checking whether `/api/manifest` is served at all.

## `apps/web/components/coach-marks/overlay.model.ts`

- **Line 31.**
  - Said: The top bar is nav.tsx's h-14 (and overlay.tsx cites components-relative nav.tsx).
  - Does: The file is app/(app)/nav.tsx, not beside the component; the path in overlay.model.ts was corrected in the comment.

## `apps/web/components/coach-marks/overlay.tsx`

- **Line 115.**
  - Said: "null while looking, or when nothing was found; a Box once found" sits directly above `const platform = usePlatform();`.
  - Does: It describes the `spot` state declared on the following line, not `platform`. Left in place (code order untouched) and reworded to name `spot`.

## `apps/web/components/icons.tsx`

- **Line 222.**
  - Said: The `solid` prop doc said it fills a glyph drawn as a filled outline, "like `hand`".
  - Does: The glyph drawn solid is `stopHand` (chat-tool-answers.tsx and message-list.tsx map the 'hand' permission glyph to ICONS.stopHand and pass solid for it); ICONS.hand is the stroked pan cursor (mockup-viewer.tsx renders it without solid), as the comment on stopHand itself says. The false comment was deleted.

## `apps/web/components/token-surface-breakdown.tsx`

- **Line 1.**
  - Said: The header said the breakdown has "the same five buckets" (while itself naming six: chat, chat spaces, code spaces, agents, images, documents).
  - Does: SURFACES holds six entries (chat, spaces, codeSpaces, agents, images, documents). The count was dropped from the rewritten comment.
- **Line 17.**
  - Said: The comment calls the purple surface "Agents" ("distinct from the Agents purple"); apps/web/components/usage-chart.tsx line 34 says the same.
  - Does: In token-surface-breakdown.tsx the purple row's label is 'Bots' (key 'agents'). Naming drift only; the comment text was kept as it was.

## `apps/web/e2e/ab-screens.spec.ts`

- **Line 76.**
  - Said: "The dev server's own badge is not the app's", placed above `await drawn(page)` in the screenshot loop.
  - Does: The line under it only calls drawn(page); the badge is hidden inside drawn() by addStyleTag, where the same comment already stands (line 58). Misplaced duplicate rather than false; kept and tagged why.

## `apps/web/e2e/agent-run.spec.ts`

- **Line 81.**
  - Said: The run page follows the run live (then: reload until it is no longer in flight).
  - Does: The test does not rely on any live following: it calls page.reload() in a retry loop until the stub's reply is visible. Weak contradiction; the comment was deleted as a restatement of the steps.

## `apps/web/e2e/code-services-page.spec.ts`

- **Line 1.**
  - Said: The sandbox stub seeds the same allowed service images that migration 121 does.
  - Does: packages/db/src/migrations/121-pipeline-templates.ts seeds pipeline templates; the allowed service image rules (code_service_image_rules) are inserted by 122-code-project-services.ts. The migration number was dropped from the rewritten comment.

## `apps/web/e2e/code-subagent.spec.ts`

- **Line 1.**
  - Said: The header said the card reads "Sub-agent reported".
  - Does: The test asserts the card contains 'Helper bot reported' (and the Stop button is 'Stop helper bot'). The stale wording was dropped in the rewrite of the header.

## `apps/web/e2e/code.spec.ts`

- **Line 196.**
  - Said: Not a false claim, but at odds with AGENTS.md: three comments (also at the chat-page and tree/diff-route assertions, and near the end of the file) justify a per-assertion timeout by a dev server's first-hit compile.
  - Does: AGENTS.md says a spec does not carry a "cold" allowance of its own on a page assertion (it is said once in playwright.config.ts). The code keeps explicit timeouts on those page assertions; comments were kept as why: and the code left alone.

## `apps/web/e2e/keys.spec.ts`

- **Line 242.**
  - Said: Hydrated first: a click before it lands on nothing.
  - Does: The line under it waits for page.waitForLoadState('networkidle'), not the suite's hydrated(page) helper, so hydration is approximated by network idle rather than waited for. Comment kept as a why:, code untouched.

## `apps/web/e2e/menu-keys.spec.ts`

- **Line 35.**
  - Said: Up from the first wraps to the last; End and Home go to the ends.
  - Does: Only Home and ArrowUp are pressed under it; End is never pressed anywhere in the spec, so End going to the last item is not exercised. Comment deleted.

## `apps/web/e2e/nav-shell.spec.ts`

- **Line 1.**
  - Said: The header said the app menu is "absent (a drawer) on a phone", as if the spec covers the phone drawer.
  - Does: The drawer branch runs only when testInfo.project.name === 'mobile', and playwright.config.ts defines only desktop-light and desktop-dark, so that branch never runs. I dropped the claim from the header; the code is untouched.

## `apps/web/e2e/new-bot.spec.ts`

- **Line 14.**
  - Said: The header said the draft is "carried out by the agents worker the memory server runs in-process".
  - Does: Per AGENTS.md the suite's app servers run on Postgres databases (renkei_e2e_w<i>) with the workers embedded; there is no memory server. I removed the stale wording.

## `apps/web/e2e/oauth-consent.spec.ts`

- **Line 12.**
  - Said: The header said the client registers "once per project" (and "Pinned Chromium").
  - Does: The clients map lives at module scope, so it is one client per project per worker process, as the comment on the map itself says. I dropped the header's version and kept the accurate one on the map.

## `apps/web/e2e/powerbi.spec.ts`

- **Line 105.**
  - Said: "Save stores the ceiling the tools came to, then which tools are off (none)", implying an order between the two PUTs.
  - Does: The two PUT responses are awaited together in Promise.all and no order is asserted. I deleted the comment as a restatement.

## `apps/web/e2e/salesforce-admin.spec.ts`

- **Line 106.**
  - Said: The connectors page reads the config through a 60-second cache that a save elsewhere does not clear, so the assertion is retried with toPass.
  - Does: apps/web/e2e/server-env.ts starts every suite server with RENKEI_CONFIG_CACHE_TTL_MS=0, and salesforce.spec.ts says that same cache is zero in the suite. The comment looks stale; it was kept (tagged why:) because the retry code under it still stands. Not confirmed whether @renkei/connector-config honours that variable.

## `apps/web/e2e/salesforce.spec.ts`

- **Line 164.**
  - Said: The connectors page's config cache is zero in the suite, set in playwright.config.ts.
  - Does: playwright.config.ts does not name RENKEI_CONFIG_CACHE_TTL_MS; e2e/server-env.ts sets it. The kept comment now points at e2e/server-env.ts.

## `apps/web/e2e/setup.spec.ts`

- **Line 1.**
  - Said: The suite config starts the server with e2e/setup-secret.ts's value.
  - Does: apps/web/e2e/setup-secret.ts does not exist; the spec imports E2E_SETUP_SECRET from ./constants and server-env.ts passes it as SETUP_SECRET. The reference was dropped in the rewrite.

## `apps/web/e2e/shell.spec.ts`

- **Line 1.**
  - Said: Header said the shell runs "on the suite's own database" and then "No database anywhere — see playwright.config.ts".
  - Does: The spec runs against the suite's app server on its own Postgres database (renkei_e2e_w<i>). The header was all description plus this false claim, so it was deleted.

## `apps/web/e2e/support/code-host.ts`

- **Line 93.**
  - Said: A registration written before it named scopes (or an older list) is written again, for the code hosts' OAuth apps in general.
  - Does: The scope comparison only applies to GitHub (`host.admin.endsWith('/github') && scopes !== wantsScopes`); a Bitbucket registration with an older scope list is not rewritten unless it is disabled or has no client secret. Comment kept (tagged why:) because it is true for GitHub; code left alone.

## `apps/web/e2e/support/voice.ts`

- **Line 111.**
  - Said: The org's connector settings are read through a short cache (a built app holds them for a while), so the helper polls until the service is offered.
  - Does: Not contradicted by the code under it, but AGENTS.md says the suite sets RENKEI_CONFIG_CACHE_TTL_MS=0 so a switch shows on the next request; the stated reason for the poll may be stale. Comment kept as why:. (The same file also uses page.waitForTimeout(150) in expectComposerStillWhileReading, which AGENTS.md forbids; code left alone.)

## `apps/web/e2e/uploads.spec.ts`

- **Line 1.**
  - Said: How a file is cut into parts is `lib/uploads/plan.test.ts`'s.
  - Does: apps/web/lib/uploads/plan.test.ts does not exist (only plan.ts there); the test is packages/uploads/src/plan.test.ts. I changed the reference in the comment to that path.

## `apps/web/lib/agents/force-halt.ts`

- **Line 1.**
  - Said: The header said force-halt is "gated on ROLE_OPERATOR by its only caller".
  - Does: forceHaltRun has three callers: the admin force-halt route, apps/web/lib/agents/run-halt.ts (the owner side) and apps/web/lib/agents/org-queue.ts. The comment on HALTED_ERROR in the same file itself says an operator or the owner side through run-halt.ts can halt. The false claim was removed from the header.
- **Line 1.**
  - Said: The header said a halt is "always recorded as an admin action in the run's error text — never silently indistinguishable from a normal cancel".
  - Does: The error text is the fixed HALTED_ERROR ('Halted — the task was stuck and not making progress.'), the same whoever halted it, and names no admin. Only errorKind 'force_halted' and bySubject tell it apart from a normal cancel. The false claim was removed from the header.

## `apps/web/lib/agents/llm-model-payload.ts`

- **Line 11.**
  - Said: The comment on API_SURFACES said the field picks between "OUR OWN two adapters (openai.ts vs. openai-responses.ts)".
  - Does: API_SURFACES lists four surfaces: 'chat_completions', 'responses', 'images' and 'flux'. The word "two" was dropped in the rewrite; the rest of the comment was kept.

## `apps/web/lib/agents/run-cancellation.test.ts`

- **Line 2.**
  - Said: 'only a waiting run gets woken'.
  - Does: requestRunCancellation wakes an executor when run.status is 'queued' or 'waiting' (a queued run whose cancelQueued lost the race falls through and is woken). The rewritten comment says only that a running run is not woken.

## `apps/web/lib/agents/run-halt.ts`

- **Line 74.**
  - Said: liveRuns returns the agent's queued and running runs 'oldest last, up to the request's cap'.
  - Does: It lists running runs then queued runs page by page and stops only once it has gathered at least MAX_HALTED_PER_REQUEST * 2 (checked per status loop, so it can exceed even that); nothing in the function establishes 'oldest last'. Comment deleted.

## `apps/web/lib/agents/run-labels.ts`

- **Line 62.**
  - Said: UNSETTLED_RUN_STATUSES is a literal because runs-view.ts 'pulls in kysely and @renkei/db'.
  - Does: runs-view.ts imports @renkei/db, @renkei/agents and @renkei/delegate-client; it does not import kysely (the store seam forbids it). The kysely claim was dropped, the @renkei/db reason kept.

## `apps/web/lib/agents/runs-view.ts`

- **Line 260.**
  - Said: The sealed attempt content is described in 'step-detail.ts in @renkei/agents'.
  - Does: No step-detail.ts exists anywhere under packages/ or apps/. The file reference was dropped from the rewritten comment.

## `apps/web/lib/agents/save.ts`

- **Line 54.**
  - Said: The `defer` option's doc said the summary write defaults to 'inline, unawaited'; the file header likewise said other callers 'may omit it for fire-and-forget'.
  - Does: `const defer = options.defer ?? ((task) => after(task))`: an omitted defer falls back to Next's after(), as the comment on that line itself says. Both false claims were deleted.

## `apps/web/lib/app-manifest.ts`

- **Line 3.**
  - Said: buildManifest is shared by app/manifest.ts and app/api/manifest/[slug]/route.ts (the per-tenant manifest linked from app/(app)/layout.tsx).
  - Does: app/api/manifest/[slug]/route.ts does not exist; the only caller of buildManifest is app/manifest.ts, with '/'. Comment deleted.

## `apps/web/lib/atlassian-user-access.ts`

- **Line 28.**
  - Said: "Which of the three Atlassian apps a caller wants to act through."
  - Does: AtlassianUserProvider is a union of two providers only (ATLASSIAN and ATLASSIAN_CONFLUENCE), and the repo has five Atlassian apps. Comment deleted.

## `apps/web/lib/audit-events.ts`

- **Line 217.**
  - Said: "A CI target added or changed (Organization → Targets)."
  - Does: It sat directly above the comment and member for 'ci.environments_saved'; the target events ('ci.target_saved', 'ci.target_deleted') are further down with no comment. Misplaced comment deleted.
- **Line 239.**
  - Said: targetKind is "'connector' | 'agent'"
  - Does: targetKind is a plain string, and callers pass many other kinds (code_space, settings, mirth-instance, admanager-instance, mcp-server, fileshare, ...). Comment deleted.

## `apps/web/lib/chart-data/shape.ts`

- **Line 1.**
  - Said: The header listed the steps as keep columns, group and total, sort, keep the first N, and said they run in that order whatever order they are written in.
  - Does: shapeTable groups first and only then keeps columns (shape.columns is checked against the grouped table's columns), then sorts, then limits. The rewritten comment now says only that the order is fixed, without naming the wrong order.

## `apps/web/lib/chat/access.ts`

- **Line 1.**
  - Said: The header's rules list who resolves for a chat (owner, named grantee, member of the chat's space) and then said nobody else resolves.
  - Does: resolveChatAccess also resolves the manager of the project a non-temporary chat belongs to, as viewer via 'project'. 'Nobody else resolves' was reworded; the project-manager rule is still not in the header's list.
- **Line 174.**
  - Said: A quick question (a temporary chat) is never anyone's but the asker's.
  - Does: The temporary check guards only the project-manager branch. A temporary chat with an active grant, or inside a space the viewer can access, would resolve as viewer in the branches above it. Possibly unreachable if temporary chats cannot be shared or put in a space, which this file does not show. Comment kept, tagged security.

## `apps/web/lib/chat/agent-ask-tool.ts`

- **Line 1.**
  - Said: A bot that is not in the chat is refused by chat_ask_agent, with where to go instead.
  - Does: chat_ask_agent lets a non-member through when it is the bot the person addressed this turn, and then adds it to the chat. The same header does count addressing as bringing the bot in, so it is loose rather than false; kept. Separately (code, not a comment): chat_add_bot ignores addChatMember's result and always reports 'joined this chat', also for a bot that was already a member (409).

## `apps/web/lib/chat/agent-ask-view.ts`

- **Line 66.**
  - Said: SpaceTeamMember.canAsk: the viewer may ask it if it is their own or shared with them.
  - Does: listSpaceTeam in agent-asks.ts sets canAsk to access !== null && agent.enabled, so a switched-off agent is not askable either (the ChatMember.canAsk comment does say 'and switched on'). An omission more than a false claim; comment kept as it was, tagged.

## `apps/web/lib/chat/agent-asks.ts`

- **Line 1.**
  - Said: NOTE, not a contradiction: scripts/audit/comment-review.mjs verify counts a deleted comment line that sat between two code lines as a code change, because stripping the comment from HEAD leaves a blank line there.
  - Does: To get verify to 0 a blank line was left where such a comment was deleted, 14 places in 5 files: changelog.ts (before heading), chart-data/table.ts (2), chat/access.ts (before via), chat/agent-ask-view.ts (4), chat/agent-asks.ts (6: between the EARLIER_* and BRIEF_* constants, before const pending). No tokens changed. Other batches will hit the same thing with the apply script's delete.

## `apps/web/lib/chat/artifact-access.ts`

- **Line 1.**
  - Said: The header said an artifact has 'four doors' (owner, shared-with, space member, chat reader) and that nobody else resolves.
  - Does: resolveArtifactAccess has a fifth door: any member of a project that holds the file resolves with role 'read' via 'project'. The 'four doors' count was dropped and 'nobody else resolves' reworded to 'a viewer who does not resolve gets null'; the project door is still not in the header's list.

## `apps/web/lib/chat/artifact-bulk-job.ts`

- **Line 1.**
  - Said: The row is the queue, the apply-job way (lib/jira-admin/apply-job.ts), and a job taken over carries on rather than ending as an apply job does.
  - Does: apps/web/lib/jira-admin/apply-job.ts does not exist (no apply-job file anywhere in the repo). The file reference and the comparison were dropped; the rest of the header was kept under why:/invariant: tags.

## `apps/web/lib/chat/artifact-digest.ts`

- **Line 142.**
  - Said: resolveDigestLlm: resolving the model and recording its call still take the database handle; without one there is no model.
  - Does: The function calls resolveAgentLlm(null) with no database handle and has no check for one; it returns null only when resolution fails or throws. Looks stale from before the data store seam; comment deleted.

## `apps/web/lib/chat/artifact-library.ts`

- **Line 79.**
  - Said: createOwnedArtifact: a row that fails to insert after the key is minted leaves a key the sweep prunes.
  - Does: On a failed createAttachment the function deletes the key itself (deleteKey('artifact', id)) before returning; nothing is left for a sweep. The claim was removed; only the 'key is minted first so the text seals under it' reason was kept.
- **Line 727.**
  - Said: replaceArtifactBytes: the new row takes the old id after the old row's bytes are dropped.
  - Does: The order is the reverse: artifacts.adoptContent(row.id, temp.val.id) runs first, and the old blob is deleted (store.val.deleteObject(row.blobKey)) only afterwards. The ordering claim was removed; the 'done as a swap' reason was kept.

## `apps/web/lib/chat/artifact-tools.test.ts`

- **Line 17.**
  - Said: The library calls below still take a database handle; the mocks never touch it.
  - Does: artifact-tools.ts calls attachToSpace, renameArtifact, artifactImpact and deleteArtifact with plain inputs or rows, no database handle. Stale; comment deleted.

## `apps/web/lib/chat/attachments.ts`

- **Line 1.**
  - Said: Header: "the store holds a `renc2b` buffer it cannot read"
  - Does: storeSealed writes every new file as a `renc3b` chunked sealed file (cipher.sealStream); renc2b is only read back for older files (isResourceSealedBytes branch). The format name was dropped from the header.

## `apps/web/lib/chat/chart-source.ts`

- **Line 75.**
  - Said: filesOf returns "the chat's own files, then its space's, oldest first within each"
  - Does: With a space it returns [...space artifacts, ...own]: the space's files come first, then the chat's own. Comment deleted. pickByName/findAttachment may depend on this order when a name is in both, so the order is worth a look.

## `apps/web/lib/chat/chat-delegate.ts`

- **Line 82.**
  - Said: "What a sub-agent working one of the chat's tasks is told about it (tasks/tools.ts)" above DISCOVERY_NOTE
  - Does: DISCOVERY_NOTE is the find_tools hint (more connectors are available than listed); the task note is taskNote(linked) from subagent-tasks. The comment was left over from another constant. Deleted.

## `apps/web/lib/chat/chat-keys.ts`

- **Line 52.**
  - Said: KeyedResource is "its id, tenant and owner"
  - Does: The interface has only id and ownerSubject; there is no tenant field. Comment deleted.

## `apps/web/lib/chat/chat-local-tools.ts`

- **Line 1.**
  - Said: Header: a chat in a space gets "no personal memory or recall tools either"
  - Does: recallTools() is pushed for every non-temporary chat, in a space or not (the comment at that line says recall sees the space's own chats in a space). Only userMemoryTools is withheld in a space. "or recall" dropped from the header.
- **Line 1.**
  - Said: Header: chat_compact is the one tool offered unconditionally, "each of the others is registered only when it can do something"
  - Does: chatRenameTool, mockupTools, askFormTools, widgetStateTools and platformTools are also pushed for every chat with no condition. Header reworded to "a tool that depends on something is registered only when it can do something".

## `apps/web/lib/chat/chat-permissions.ts`

- **Line 74.**
  - Said: rememberChatToolAnswer is "False when the name is not a tool name or the chat is gone"
  - Does: It returns null in both cases (return type ChatToolAnswers | null). Rewritten to say null.

## `apps/web/lib/chat/chat-title-tools.ts`

- **Line 1.**
  - Said: Header: the automatic title "writes no rows of its own"
  - Does: autoTitleChat calls recordLlmCall, which writes a usage-ledger row (purpose context_window; chat-title-tools.db.test.ts asserts on it). It writes no message row, which is what the function's own comment says; the header now says "no message row".

## `apps/web/lib/chat/client.ts`

- **Line 160.**
  - Said: A doc comment "The chat spaces a chat can be moved into." sat directly above askableAgents (followed by that function's own doc comment).
  - Does: askableAgents lists the agents a person may ask; the spaces a chat can move into come from listSpaces further down. The orphaned comment described nothing under it and was deleted.

## `apps/web/lib/chat/compaction.ts`

- **Line 416.**
  - Said: compactChat returns null when there are "fewer than CHAT_COMPACT_MIN_FOLD messages outside the keep-recent window".
  - Does: The check is on foldCandidates(), which also counts every tool-results row inside the recent window, so a pass can run with fewer than CHAT_COMPACT_MIN_FOLD rows outside the window. The comment was reworded to "fewer than CHAT_COMPACT_MIN_FOLD candidates". Note for the main session: verify counts a blank line as code, so where an own-line comment with no blank line above it was deleted, a blank line was left in its place (12 places in client.ts, code-languages.ts, compaction.ts, compaction.test.ts, image-source.ts, image-source.test.ts). Rewrites were applied with a helper at /tmp/claude-0/s/317479279795/scratchpad/b061/rw.mjs (decisions in d1.json to d5.json beside it); nothing under scripts/ was touched.

## `apps/web/lib/chat/tool-prefs.ts`

- **Line 53.**
  - Said: When a person has no saved default toolset, a new chat falls through to the space's toolset, then the core set (see effectiveToolConfig).
  - Does: effectiveToolConfig in apps/web/lib/chat/tool-config.ts returns chat ?? space ?? userDefault ?? defaultToolConfig(kind): the space's toolset is consulted before the saved default, not after it, and a null default falls to the built-in default for the kind (the code default for a code space, not always the core set). The false sentence was removed; the rest of the comment was kept.

## `apps/web/lib/chat/turn-runner.test.ts`

- **Line 2100.**
  - Said: Explains `expect(outcome.iterations).toBe(5)` as "The sub-agent call, its result, the reply plus one per nudge".
  - Does: The 5 is model calls: the sub-agent call, the reply, and one more reply for each of the 3 nudges; the tool result is not counted. Rewritten without "its result".
- **Line 2124.**
  - Said: Explains `expect(outcome.iterations).toBe(2)` as "The tool call, its result, and the final reply" (three things).
  - Does: iterations counts model calls only: the scripted provider gives two replies (the tool call and the final text); the tool result is not an iteration. Rewritten to name the two model calls.

## `apps/web/lib/chat/turn-runner.ts`

- - Said: Process note, not a comment: scripts/audit/comment-review.mjs verify reports CODE CHANGED when an own-line comment sandwiched between two code lines is deleted with its line.
  - Does: verify strips comments but leaves the whitespace-only line, which prettier keeps as a blank line in the HEAD version; the edited version has none. To get 0 differing I left one blank line where 8 such member comments were deleted (turn-store.ts before `model`, turns.ts before `resumeCount`, views.ts before `attachments`, `spaceBranch`, `temporary` (ChatListItem), turn-runner.ts before `clearToolPermission`, `subagentTool`, `resume`). The script's own `apply ... delete` would hit the same false positive.
- **Line 645.**
  - Said: The doc comment describing raceTimeout ('Bounds a promise that has no cancellation of its own ...') sat above class LocalToolTimeout, followed by a second doc comment for the class.
  - Does: raceTimeout is defined about 20 lines further down; the comment is attached to the wrong declaration. Kept in place as 'why: raceTimeout bounds ...' (naming the function) since moving nothing was safest; the class's own what-comment was deleted.
- **Line 1065.**
  - Said: askPermission 'resolves with the person's decision, timeout, or canceled'.
  - Does: It also resolves 'suspended' (shutdown), which the return type and the code include. Omission rather than a false claim; the comment was kept as an invariant with its wording, the suspend case being documented by the comment at the `if (answer === 'suspended')` line.

## `apps/web/lib/chat/turn-store.ts`

- **Line 1.**
  - Said: The file header said this is 'the only place the loop's append/flush/cancel/finish touch Kysely'.
  - Does: The file touches no Kysely at all: every call goes through helpers (insertMessage, updateMessageContent, finishTurn, heartbeatTurn ...) that use getDataStore(). The header was deleted.

## `apps/web/lib/chat/turns.ts`

- **Line 25.**
  - Said: ToolPermissionRecord: '`decision` absent = still waiting'.
  - Does: The field is typed `ToolPermissionDecision | null` and parseToolPermission normalises a missing decision to null; rewritten as 'a null `decision` means still waiting'.

## `apps/web/lib/chat/views.ts`

- **Line 31.**
  - Said: 'A content block as rendered: attachments carry size, not bytes.' sat directly above WidgetDecisionState.
  - Does: WidgetDecisionState is a widget card's receipt, not a content block; the comment belonged to ChatBlock further down (misplaced, and it only restated the type). Deleted.
- **Line 97.**
  - Said: ChatMessageView.attachments: 'Attachments the person sent with this prompt (Phase 5 fills these)', as if the field were not yet filled.
  - Does: Attachments are implemented and filled (createAttachment/toAttachmentView, AttachmentView in use). The stale comment was deleted.
- **Line 242.**
  - Said: First of two stacked doc comments on ChatView.keyUnavailable gave the reasons as two: the key is not delegated to this session, or the person has not enrolled.
  - Does: The type has four reasons: 'delegation' | 'not-enrolled' | 'no-key' | 'delegate'. The two comments were merged into one invariant without the two-reason list.

## `apps/web/lib/chat/widget-state-tools.db.test.ts`

- **Line 251.**
  - Said: The card's own decision lands between the tool's read and its write (a race), and the tool wrote nothing.
  - Does: The test records the card's decision before the tool runs at all, so only the plain 'already decided when the tool reads' path is exercised (as the comment a few lines below admitted). The between-read-and-write branch in widget-state-tools.ts is not covered by this test. Both comments were deleted.

## `apps/web/lib/chat/widget-tools.ts`

- **Line 226.**
  - Said: On ALREADY_RUNNING the decision note is kept rather than dropped outright (the branch used to return turn-running with nothing written).
  - Does: The branch calls appendWidgetModelContext, which goes through insertMessageWhenIdle (apps/web/lib/chat/messages.ts) and refuses while a turn of the chat runs. Unless the turn ended in the meantime, the result is still { ok: false, reason: 'turn-running' } with nothing written. The comment was rewritten to say only that the append is tried; the claim that the note is kept was removed. Code untouched.
- **Line 308.**
  - Said: reportDecision and updateModelContext fire from ui.ts's `finishDone`.
  - Does: finishDone is not in apps/web/lib/mcp-widgets/src/ui.ts; it is defined in the card bundles (act-preview.ts, chat-message.ts). The rewritten comment says "a card's `finishDone`" instead.

## `apps/web/lib/ci/pipeline-assistant.test.ts`

- **Line 247.**
  - Said: "41 rounds of listing — far past any round limit — then the answer."
  - Does: MAX_ROUNDS in pipeline-assistant.ts is 100, so 41 rounds is under the round limit; what the test actually crosses is MAX_LISTINGS (40). Comment deleted.

## `apps/web/lib/ci/pipeline-assistant.ts`

- - Said: NOTE (not a contradiction): the verify script reports CODE CHANGED when an own-line comment sitting directly between two statements is deleted, because stripping the comment at HEAD leaves a blank line that the edited file lacks.
  - Does: To get verify to 0, eight such spots in test files (pipeline-assistant.test.ts x3, pipeline-builder.test.ts x1, report-step.test.ts x2, targets.test.ts x2) now have a blank line where the deleted comment was, and three comments were kept tagged instead of deleted (UNFINISHED in pipeline-assistant.ts, CliDownload.label in cli/downloads.ts, the `file:` expectation in pipeline-assistant.test.ts). No code tokens changed. Other batches will hit the same verifier behaviour.

## `apps/web/lib/ci/pipeline-builder-access.ts`

- **Line 28.**
  - Said: BuilderContext.scopes: "null when not connected."
  - Does: builderContext only reads the grant's scopes when options.write is set; on any non-write request scopes is null even for a connected person. Comment now says both cases.

## `apps/web/lib/ci/pipeline-builder.ts`

- **Line 625.**
  - Said: openPipelinePullRequest: "Save the branch's pipeline, render it, and put the file in a pull request" (save first).
  - Does: It renders first and returns before savePipeline when rendering fails, so nothing is saved either. Minor order mismatch; comment reduced to "invariant: nothing is written when the file cannot be rendered."

## `apps/web/lib/ci/runners.ts`

- **Line 299.**
  - Said: "A token Bitbucket has stopped taking is asked for again next time" (implies the consumer tokens are dropped when a token is refused).
  - Does: In bitbucketRunnersNow the consumerTokens map is cleared on any non-200 answer (403, 404, 5xx too), and it clears every consumer's token, not just this account's. bitbucketAccountCall (line 283) clears only on 401. Comment kept with a why: tag; code untouched.

## `apps/web/lib/ci/targets.ts`

- **Line 30.**
  - Said: The doc on HostRead.connected read "No service account for this host."
  - Does: The field is true when there is a service account (bitbucketAsOne returns connected: false only when there are no workspaces). The comment was inverted; rewritten as "invariant: false when there is no service account for this host."

## `apps/web/lib/cli/sign-in.ts`

- **Line 49.**
  - Said: CLI_CLAIM_ATTEMPTS_MAX (5): "Wrong grants a sign-in survives; the next one closes it", i.e. the sixth wrong grant closes it.
  - Does: apps/web/app/api/cli/sign-ins/[signInId]/claim/route.ts closes when attempts >= CLI_CLAIM_ATTEMPTS_MAX, so the fifth wrong grant closes it (it survives four). The file header already said "the fifth closes the sign-in". Rewritten as "invariant: the wrong grant of this number closes the sign-in."

## `apps/web/lib/coach-marks/progress.ts`

- **Line 75.**
  - Said: On applyCoachMarkEvent: `completed` and `dismissed` "both keep the higher of the current step and the one reported".
  - Does: Only `dismissed` (and `step`) keeps Math.max(started.stepReached, record.step). For `completed` the returned stepReached is always record.stepsTotal - 1, whatever step was reported or reached. The false sentence was removed from the comment; code untouched.

## `apps/web/lib/code/bitbucket-browse.ts`

- **Line 1.**
  - Said: The file header said "Nothing here writes": the module only reads Bitbucket for the Code pages.
  - Does: The same file exports createRepository, which creates a repository on Bitbucket and makes an initial commit (a README on `main`) through the src endpoint. The false claim was removed from the header; the code is untouched.

## `apps/web/lib/code/issue-refs.ts`

- **Line 21.**
  - Said: The doc comment on detectIssueRefs said it "falls back to the branch only when the title names nothing" (the test title in issue-refs.test.ts, 'falls back to the branch name when the title names nothing', says the same).
  - Does: `const source = title || (input.branch ?? '')`: the branch is read only when the title is empty or absent. A title that is present but names no issue never falls through to the branch (the test's own first expectation, and its inline comment, confirm this). The false sentence was dropped from the comment; the test's title is code and was left alone.

## `apps/web/lib/code/milestones.ts`

- **Line 369.**
  - Said: A doc comment 'Whether this call is a milestone: the chat's own git verbs ... and the bitbucket__/github__ acts ...; everything else is null, and folds' sat directly above the CODE_ACTS constant (followed by that constant's own doc comment).
  - Does: The code under it is the CODE_ACTS Set, not a function deciding anything; the function it describes (milestoneKindOf) is further down with no comment. The orphaned comment was deleted, not moved (no comments added where there were none).

## `apps/web/lib/code/repo-host.test.ts`

- **Line 12.**
  - Said: spaces.repo_provider is written as the constant in api/tenant/[tenantId]/code/spaces/route.ts
  - Does: That route file does not exist; the space-creation route is apps/web/app/api/code/spaces/route.ts (as repo-host.ts itself says). The kept comment now names the existing path. A stale file reference, not a code bug.

## `apps/web/lib/connector-logos.test.ts`

- **Line 48.**
  - Said: A file appearing under one of the GLYPH_ONLY names would silently win over the glyph, and for 'directory' that would put the Microsoft mark back on a panel inside the Microsoft card.
  - Does: 'directory' is not in GLYPH_ONLY; connector-logos.ts says so explicitly and lists it in EXTRA_LOGOS, which another test in the same file requires to exist on disk. I kept the first half and dropped the 'directory' clause.

## `apps/web/lib/connector-logos.ts`

- **Line 66.**
  - Said: The glyph-only marks are `knowledge`, `web-search`, `voice` and `mistral-ocr`, our own surfaces.
  - Does: GLYPH_ONLY also holds 'fileshares', 'admanager' and 'mcp' (the last two explained by their own inline comments; 'fileshares' by none). Incomplete rather than false; left as it was.

## `apps/web/lib/connector-search.ts`

- **Line 1.**
  - Said: Every query word that appears in an entry's label, keywords, summary or tool prefix counts.
  - Does: scoreConnector also matches the word against entry.capabilityKey. The comment is incomplete rather than false; I left the wording as it was.

## `apps/web/lib/connectors/user-catalog.ts`

- **Line 74.**
  - Said: File shares and Mirth instances have no connector_configs row and count as provisioned when any share (instance) exists.
  - Does: availableEntries does this only for 'fileshares' (input.anyShares). A Mirth entry, like every INSTANCE_PRODUCTS key, always returns false here; its servers are offered by instanceEntries instead. I kept the file-share half and dropped the Mirth half.
- **Line 101.**
  - Said: A doc comment, 'The most of an admin's context a catalog row shows: its first line, clipped', describing a length limit.
  - Does: No such constant or function follows it; it sat directly on top of instanceEntries' own doc comment, left behind by code that has moved. Deleted.
- **Line 184.**
  - Said: The connectedInstances parameter is the keys of the Mirth and ADManager Plus servers the person connected.
  - Does: resolveUserCatalog also passes Salesforce and Salesforce-admin org keys in it. Reworded to 'instance keys, as instanceKey builds them'.

## `apps/web/lib/desktop-notifications-storage.ts`

- **Line 1.**
  - Said: The localStorage key is scoped by tenant, matching the keys elsewhere in apps/web (see notification-permission-nudge.tsx), so each tenant signed into from one browser has its own answer.
  - Does: storageKey() returns the constant 'renkei:desktop-notifications-enabled' with no tenant in it, so every tenant in the browser shares one answer. The file notification-permission-nudge.tsx also does not exist. I deleted the claim; the code may be the bug.

## `apps/web/lib/github-app.ts`

- **Line 1.**
  - Said: The header said a GitHub App carries "an App ID and a numeric slug/name" for building the installation link.
  - Does: The slug is the string field `appSlug`, the App's public slug as in github.com/apps/<slug>, not a number. The word "numeric" was dropped in the rewrite; code untouched.

## `apps/web/lib/jira-admin/space-screens.ts`

- **Line 1.**
  - Said: The header pointed to lib/jira-admin/space-field.ts as the code that puts a field on a space.
  - Does: No such file exists at apps/web/lib/jira-admin/space-field.ts. The reference was dropped from the rewritten header.

## `apps/web/lib/keys/browser/flows.ts`

- **Line 361.**
  - Said: pollDeviceAsk answers the key once another device sealed it, 'expired', or null while waiting.
  - Does: It also returns 'gone' (on a 404, and when the sealed box does not open to 32 bytes). Comment reduced to the part that holds: null means still waiting.

## `apps/web/lib/log-query.test.ts`

- **Line 271.**
  - Said: "Should not have accountId since operator didn't provide it"
  - Does: The assertion checks that the accountId value the caller typed in the query ('anyone') is stripped. Restricted keys are removed for operators too, whether or not an owner is passed. Comment deleted.

## `apps/web/lib/logging/bored-logger.ts`

- **Line 1.**
  - Said: The module header said the file re-exports React UI components for admin dashboards (LogTable, LogSearchBar, LogLevelFilter, LogCard, PurgeLogsDialog, formatTimestamp, FilterExpr and others).
  - Does: The file exports only initializeLogger, getLogger, flushLogger, closeLogger and the four log* helpers. The UI re-exports live in apps/web/lib/logging/bored-logger-client.ts. Claim deleted.
- **Line 20.**
  - Said: "Tenant-agnostic application logger. Logs can be filtered by tenant_id attribute."
  - Does: Nothing in the file sets a tenant_id attribute on the logger or on any line it writes; the helpers attach actor fields, accountId and who. Comment deleted.

## `apps/web/lib/mcp-tools/admanager/index.ts`

- **Line 1210.**
  - Said: Section comment: "Group membership — additive verbs only; see docs/admanager-connector-design.md."
  - Does: The same section registers admanager_remove_user_from_groups_preview / _confirm (removeGroupsHandler), which removes a user from groups; the file's own header also lists "add, remove, or copy". The comment was deleted.

## `apps/web/lib/mcp-tools/admanager/tools.test.ts`

- **Line 2.**
  - Said: File header described "the additive-only group-membership semantics" of the admanager tools.
  - Does: The tools include a remove-from-groups preview/confirm pair, so membership is not additive-only; only the copy tool is merge-only. The header only described what the tests cover and was deleted whole.

## `apps/web/lib/mcp-tools/agents/index.ts`

- **Line 1.**
  - Said: File header (old lines 46-51): agent_run_now "brings a SCHEDULED agent's next run forward and does nothing else", and an agent that fires from an API key comes back with that reason (is refused).
  - Does: agent_run_now also starts an agent with an enabled API trigger: it takes `inputs`, checks them with apiRunInputsIssue and creates a manual run with them as initial state, taken before the schedule. Only agents with neither a schedule nor an API trigger are refused. The false claim was removed from the header; the true parts (off / event / chain agents refused, agent-run callers refused) were kept.

## `apps/web/lib/mcp-tools/attempt-context.ts`

- **Line 63.**
  - Said: currentAttempt() is undefined when the caller is a person "or an agent's first try".
  - Does: currentAttempt() returns whatever withAttempt stored; attemptFromHeaders accepts attempt = 1, and packages/mcp-client/src/client.ts sends the headers whenever it holds an attempt, so a first try yields { attempt: 1, ... }, not undefined (retryNote's own `info.attempt < 2` guard relies on that). Plausible rather than proven: it depends on whether the engine sets the attempt on try 1. The "first try" claim was removed.

## `apps/web/lib/mcp-tools/bitbucket/client.ts`

- **Line 3.**
  - Said: (Note for the coordinator, not a contradiction.) Deleting a comment that sat directly between two statements or members makes comment-review.mjs verify report CODE CHANGED, because the stripped comment leaves a blank line in the HEAD version only.
  - Does: In three places (bitbucket/client.ts between accountId and username; capability-gate.test.ts before the last expect of the external-client test; cards/index.test.ts before the findVisible expect) a blank line now stands where the deleted comment was, so verify passes. Whitespace only, no tokens changed.

## `apps/web/lib/mcp-tools/cards/index.ts`

- **Line 260.**
  - Said: "`source` says who put the card here, which was fetched and then dropped".
  - Does: The code under it prints `from ${row.source}` in each line, so it is no longer dropped; the clause described the past. Kept the reason, removed the "fetched and then dropped" clause.

## `apps/web/lib/mcp-tools/common.ts`

- **Line 249.**
  - Said: projectKeySchema was described as "Space keys without the issue number, for creation".
  - Does: The schema validates Jira project keys (its message says "uppercase project key, e.g. SCRUM"), not space keys. Comment deleted.
- **Line 324.**
  - Said: sprintUrl: "Generate a link to a Jira sprint board" (for the given board).
  - Does: Not a comment contradiction so much as a likely bug: the URL hardcodes the project key, `${siteUrl}/software/projects/SCRUM/boards/${boardId}`, so a board in any other project gets a wrong link. Code left alone; the what-comment was deleted.
- **Line 612.**
  - Said: "The failure path below keeps its bodies" (in the comment above the success debug log in jiraFetch).
  - Does: The failure path is above that comment (the `if (!response.ok)` block that throws), not below. Reworded to "The failure path keeps its bodies".

## `apps/web/lib/mcp-tools/confluence/confluence-auth.ts`

- **Line 37.**
  - Said: oauthConfluenceAuth is "Production's only implementation: the caller's own Confluence grant".
  - Does: It calls resolveConfluenceAccess(context), which uses the organization's account when context.confluenceOrganizationAccountId is set (client.ts), so it is not always the caller's own grant. Comment deleted.

## `apps/web/lib/mcp-tools/confluence/confluence.integration.test.ts`

- **Line 2.**
  - Said: Header said client.ts's confluenceRequest "now sends `access.authHeader` rather than a hardcoded Bearer" and that ConfluenceAccess "carries a full `authHeader` now".
  - Does: ConfluenceAccess (confluence/client.ts) has no authHeader field; it carries `auth: AuthedFetch`, a fetcher, and confluenceRequest sets no Authorization at all (the delegate or the PAT fetcher attaches it). The false claim was removed from the header.
- **Line 102.**
  - Said: "tenantId/subject are log context only" above the test context object.
  - Does: The context built there has only `subject`; there is no tenantId. Rewritten to name subject only.

## `apps/web/lib/mcp-tools/fabric/index.ts`

- **Line 1.**
  - Said: The header listed what the fabric_ tools cover as "workspaces (list, read, create, rename)", while the same comment also said "Nothing here writes to Fabric".
  - Does: No workspace create or rename tool is registered. The fabric_ tools are check_access, list_workspaces, get_workspace, list_items, list_tables, list_capacities, get_notebook_definition, get_pipeline_definition, get_operation, and the export_items / propose_items / setup_pipeline preview+confirm pairs. I dropped the coverage list with its create/rename claim and kept "nothing here writes to Fabric" as an invariant.

## `apps/web/lib/mcp-tools/fileshares/index.ts`

- **Line 183.**
  - Said: The PHI access record is "written after the file server answered, never in the way of the answer"
  - Does: Possible mismatch, not confirmed: in fileshare_download_file the handler awaits recordAccess before it builds and returns the link, so the insert does sit in front of the answer (it only does not throw). The sentence was kept as an invariant because the other call sites were not checked.

## `apps/web/lib/mcp-tools/github/repositories.ts`

- **Line 68.**
  - Said: installationIdFor's result is "cached per call site, never across calls"
  - Does: Nothing is cached at all: the function calls GET /user/installations every time it runs, and its one caller (line 156) holds no cache either. The comment was rewritten to say only that the list is read again on every call; code untouched.

## `apps/web/lib/mcp-tools/graph/graph-auth.ts`

- **Line 60.**
  - Said: oauthGraphAuth is "Production's only implementation: the caller's own Microsoft grant."
  - Does: organizationGraphAuth, a few lines below in the same file, is a second production implementation (kind 'oauth', resolving the organization's SharePoint account). Comment deleted.

## `apps/web/lib/mcp-tools/jira-admin/automation-tools.test.ts`

- **Line 2.**
  - Said: Header listed what must hold, including: proposals write nothing; a new rule needs a trigger and steps or a rule to copy; an update stores the whole rule with the `updated` stamp it read; a run resolves issue keys to ids; and a stand-in change-request store.
  - Does: The file has five tests, all on the two read tools (list, filter by space, no token saved, show a rule, refuse a shared name). Nothing proposes, updates or runs a rule, and automation-tools.ts registers only two reads. Header cut down to the claims the tests cover.

## `apps/web/lib/mcp-tools/jira-admin/client.ts`

- **Line 215.**
  - Said: On jiraAdminSend: "Nothing here writes to Jira: it carries the reads Jira only answers to POST".
  - Does: Not a hard contradiction, kept as an invariant: the one caller (lib/jira-admin/automation.ts) is a POST read. But the function accepts PUT and DELETE, and the error path in jiraAdminRequest words a timed-out non-GET as a change that "may still have gone through", so the code is built for writes the comment says never happen.

## `apps/web/lib/mcp-tools/jira-admin/screen-tools.test.ts`

- **Line 2.**
  - Said: Header said the file tests jira_admin_get_space_screens and jira_admin_propose_screen_changes against a stand-in change-request store: proposing only reads Jira, a screen shown by several spaces is refused until told to, fields are resolved for take-off/move/put-on, ambiguous names refused.
  - Does: Only jira_admin_get_space_screens is tested (two tests). No jira_admin_propose_screen_changes tool is registered anywhere in jira-admin/ (it is only mentioned inside description strings in screens.ts), and tools.test.ts asserts that nothing proposes. Header cut down to the read's claim.

## `apps/web/lib/mcp-tools/jira-admin/space-tools.test.ts`

- **Line 2.**
  - Said: Header said the file tests the template tools and jira_admin_propose_space, and that proposing a space reads Jira without writing and checks key, name, lead, members and a template's schemes before saving the proposal.
  - Does: The tests cover only save, list, and compare of space templates. No jira_admin_propose_space tool is registered (only named in a description string in templates.ts). The fixture still carries routes for a new key/name check and a user search that no remaining test appears to need. Header cut down to the template claims.

## `apps/web/lib/mcp-tools/jira-service-management/jsm.ts`

- **Line 1103.**
  - Said: In the empty catch of jsm_create_request_preview: "preview renders with ids" when the desk/request-type name lookups fail.
  - Does: The card never shows bare ids on that path: the desk falls back to 'Service desk' / 'The selected service desk', and a numeric request type to 'The selected request type' (only a type given by name is shown as given). Comment rewritten to "why: a failed read costs the labels only."

## `apps/web/lib/mcp-tools/jira/approval-preview.ts`

- **Line 47.**
  - Said: On controlKindFor: "an array value can't go in a plain text-array box".
  - Does: An array-shaped value with no resolved option list is given exactly the 'text-array' control (`kind: isArrayValue ? 'text-array' : 'text'`). Probably meant "plain text box"; the false clause was dropped from the rewritten comment.

## `apps/web/lib/mcp-tools/jira/field-schema.ts`

- **Line 53.**
  - Said: JiraField.allowedValues is "fetched from createmeta".
  - Does: enrichFieldsWithAllowedValues fills it from editmeta for an update and createmeta for a create, and buildFieldUpdates fills Request Type from the service-desk API (/rest/servicedeskapi/requesttype) when meta has none. Minor; comment kept as written with an invariant tag (HEAD line number).
- **Line 708.**
  - Said: buildFieldUpdates "refuses on the first unresolvable name rather than sending a partial update" (a half-applied planning session is worse than one that failed outright).
  - Does: It never refuses: each unresolvable name or unfit value is pushed onto `problems` and the loop continues, returning the fields that did resolve. Callers (bulk.ts, write.ts) send that partial set and only stop when no field resolved at all. The whole docblock was deleted (HEAD line number).

## `apps/web/lib/mcp-tools/jira/markdown.ts`

- **Line 97.**
  - Said: Post-process to convert @accountId patterns to mention nodes
  - Does: processMentions converts Jira wiki-markup [~accountId] patterns, not @accountId; an @name in the text is left alone. Comment deleted.
- **Line 542.**
  - Said: Account IDs are UUIDs with a numeric prefix (e.g., 557058:xxx-xxx-xxx).
  - Does: accountIdOf accepts three forms: [~accountid:ID], a bare 24+ hex id, and a colon-separated id (557058:uuid, qm:uuid:uuid). The false sentence was dropped; the comment now only keeps the vendor fact that Jira wiki markup uses [~accountId] for mentions.

## `apps/web/lib/mcp-tools/jira/sprints.ts`

- **Line 25.**
  - Said: SprintMembership.active: "More than one is possible across boards"
  - Does: The primary (Agile API) path in sprintMembership returns at most one active sprint (the single fields.sprint name); only the customfield fallback can return several, and it mixes closed sprints in. Mild mismatch; the comment was kept (tagged invariant) because it describes the field, not that path.

## `apps/web/lib/mcp-tools/jira/transcript.ts`

- **Line 642.**
  - Said: The doc comment "Shift confidence by how well the reading fits the meeting" sat on the EXPECTED_IN constant
  - Does: The behaviour it describes belongs to weighForMeeting, the function below the table. Not false, only misplaced; the rule (downward only, one step) was kept in place under invariant.

## `apps/web/lib/mcp-tools/jira/write.ts`

- **Line 44.**
  - Said: A heading "// Type guard functions" above the next declaration
  - Does: The declaration under it is resolveAssigneeId, an async assignee resolver, not a type guard. Stale heading; deleted.

## `apps/web/lib/mcp-tools/kind-stamp.ts`

- **Line 1.**
  - Said: Header called the wrapper "Fifteen lines" and quoted a note from run-actions.ts verbatim
  - Does: The wrapper (withKindStamp plus stamped) is about 40 lines. The size claim and the quoted note were dropped in the rewrite; the reasons were kept. I did not check that the quote still exists in run-actions.ts.

## `apps/web/lib/mcp-tools/knowledge/index.ts`

- **Line 201.**
  - Said: SOURCE_FILTERS maps product names onto a connector provider ('microsoft', not 'outlook') with the finer split in metadata.kind; sourceNameOf's comment likewise speaks of `microsoft` as the storage provider.
  - Does: No entry of SOURCE_FILTERS maps to provider 'microsoft' and none pins a `kind`; every name maps to a provider of its own. The comments were reworded to the general reason, without the 'microsoft'/'outlook' example. The kind handling in sourceNameOf/sourceFiltersFor is currently unused by any entry.

## `apps/web/lib/mcp-tools/knowledge/source-filters.test.ts`

- **Line 78.**
  - Said: "The column says 'microsoft'; nobody calling this tool would guess that" (and the test title says a product name maps onto the stored provider, not the product name).
  - Does: sourceFiltersFor(['sharepoint']) is asserted to equal [{ provider: 'sharepoint' }]: the stored provider is 'sharepoint', the same as the product name. Comment deleted; the test title (code) is unchanged.

## `apps/web/lib/mcp-tools/logs/index.ts`

- **Line 329.**
  - Said: Non-operators stay "scoped to the account backing their own Jira grant" (the module comment and the test header say it fails closed without a Jira grant).
  - Does: The handler refuses only when both context.accountId and context.subject are missing, and the handler already returned earlier when subject is missing; so a caller with a subject but no Jira-linked accountId is not refused here, it is scoped by subject alone (unless code further down refuses, which I did not trace). Comment kept as written, tagged security; flagged as possibly inaccurate.

## `apps/web/lib/mcp-tools/lookup.test.ts`

- **Line 99.**
  - Said: "No answer: nothing reads as an id."
  - Does: The assertion under it only checks that the built card text, with the literal "filterId":"11" removed, is truthy (non-empty). It does not check that the id is absent from what a person reads. Comment deleted.

## `apps/web/lib/mcp-tools/mirth/index.ts`

- **Line 683.**
  - Said: "Read tools — registered for any connection."
  - Does: Only the first three tools after it register on `server` unconditionally; the other read tools register through gated('channels.read'), gated('messages.read'), gated('server.read') etc., so only for a caller holding that permission on some instance. Comment deleted.
- **Line 2605.**
  - Said: Both destructive registrations "re-check the per-instance opt-in"; the preview tool's description also says it "Requires destructive operations enabled for the instance".
  - Does: The handlers re-check a named permission on the instance (exposureRefusal(instanceId, 'channels.delete')), not a single destructive-operations opt-in. Comment reworded to "per-instance permission"; the description string (code) is unchanged.

## `apps/web/lib/mcp-tools/mirth/operations.ts`

- **Line 436.**
  - Said: A doc comment "What a destructive card shows: the request, every argument given, the body." stacked directly above a second doc comment, attached to the UNNAMED_RECORDS constant.
  - Does: UNNAMED_RECORDS is a map from plain-id argument names (messageId, eventId, ...) to phrases like 'One message'; it is not what a card shows. The comment was orphaned from the function it once described. Deleted; no code touched.

## `apps/web/lib/mcp-tools/onbase/index.ts`

- **Line 321.**
  - Said: A doc comment describing the PHI access trail (written after the API answered, a search records only its scope) sat directly above the registerOnbasePreviewLookups(...) call.
  - Does: The code under it registers preview-card name lookups and has nothing to do with the access trail; the comment belongs to the recordAccess helper defined about 20 lines further down. Not a false claim about behaviour, only misplaced. I moved the tagged version (invariant + security) to sit just above `const actor = phiActorOf(context)` / `recordAccess`; no code changed.

## `apps/web/lib/mcp-tools/outlook/index.ts`

- **Line 2.**
  - Said: The file header said the module is mostly reads "plus three acting tools": send a mail, create a calendar event, respond to an invite.
  - Does: The file registers 47 tools, 28 of them with readOnlyHint false (replies, forwards, drafts, categories, inbox rules, event update and cancel, and more). The stale count was deleted; the rest of the header was kept under security/invariant/why tags.

## `apps/web/lib/mcp-tools/pipeline-secrets/index.ts`

- **Line 1.**
  - Said: The header cited "widget-tools.ts's gate" beside widgets.ts, as if the file sat in lib/mcp-tools.
  - Does: The file is apps/web/lib/chat/widget-tools.ts. The reference was kept with the corrected path (lib/chat/widget-tools.ts); the gate itself was not checked.

## `apps/web/lib/mcp-tools/projects/index.ts`

- **Line 1.**
  - Said: ALWAYS_ON_CONNECTORS is in tool-config.ts (read as beside this file); registry.ts line 874 said the same of CHAT_ALWAYS_TOOLS.
  - Does: Both are in apps/web/lib/chat/tool-config.ts; there is no lib/mcp-tools/tool-config.ts. Paths corrected.

## `apps/web/lib/mcp-tools/registry.ts`

- **Line 238.**
  - Said: `organization` holds 'the Atlassian products' the caller reaches through an organization account.
  - Does: The type also has `sharepoint?: ProductConnection`, which is Microsoft. Reworded to 'the products'.
- **Line 614.**
  - Said: The organization's accounts stand in for Jira and Service Management 'when the caller has connected neither themselves'.
  - Does: Each is decided on its own: jira stands in when there is no own Jira grant, jsm when there is no own JSM grant, whatever the other is. Reworded to 'each where the caller has not connected it themselves'.
- **Line 651.**
  - Said: Jira is unconditional in provisionedConnectorsFor because reaching either caller path at all requires the caller's own Jira grant.
  - Does: organizationStandIns in the same file resolves an organization account for Jira when the caller has no Jira grant of their own (ownJira ? undefined : organizationConnectionFor('jira', work)), so a caller without their own grant does get here. Comment deleted.
- **Line 719.**
  - Said: `connector-catalog.test.ts` reads REGISTERED_CONNECTOR_KEYS so a missing catalog entry fails the suite.
  - Does: The only test that reads REGISTERED_CONNECTOR_KEYS is apps/web/lib/mcp-tools/registry-keys.test.ts. Reference corrected to that file.
- **Line 762.**
  - Said: A doc comment 'Register every tool this caller should have ... The caller supplies the server' sat directly above instanceAllowed, stacked on that function's own doc comment.
  - Does: It describes registerRenkeiTools, which is declared after instanceAllowed. I dropped the 'what' sentence and moved the reason (the caller supplies the server) onto registerRenkeiTools.
- **Line 870.**
  - Said: check_file_upload (and resolve_date) register 'on the raw server, ungated'.
  - Does: registerUploadStatusTool(server, context) is passed `server`, the one wrapped by withActPreviews(withKindStamp(withSchemaGuard(rawServer))), not rawServer. It is ungated by capability, but not the raw server. 'on the raw server' removed.

## `apps/web/lib/mcp-tools/resolve-date.ts`

- **Line 1.**
  - Said: The date chip is in packages/agents/src/steps.ts, the step-runtime's resolve_time tool in packages/agents/src/step-prompts.ts, and the engine's special case in engine.ts.
  - Does: packages/agents/src has no steps.ts, step-prompts.ts or engine.ts. RESOLVE_TIME_TOOL is in packages/agents/src/run-prompts.ts and the engine is apps/worker-agents/src/engine.ts; references corrected to those, the steps.ts one dropped. I did not find a `{t:"date"}` chip definition in packages/agents/src, so the date-chip wording may itself be stale.
- **Line 42.**
  - Said: snapUnit: minute and hour shifts snap to the hour, 'larger units to their own', the same rule as render.ts's snapUnit.
  - Does: A year shift snaps to 'month', not to its own unit, and no other snapUnit exists in the repository (the only render.ts is packages/ci-blocks/src/render.ts, which has none). Comment deleted.

## `apps/web/lib/mcp-tools/salesforce-admin/group-tools.ts`

- **Line 1.**
  - Said: The file reads groups and 'the proposal changes which sets are in it'; access is changed 'with salesforce_admin_propose_permission_set'.
  - Does: The file registers one read tool, salesforce_admin_list_permission_set_groups. No salesforce_admin_propose_* tool is registered anywhere under salesforce-admin (index.ts: 'Nothing here changes an org'). Proposal claims removed. Not a comment, so left alone: the tool's description string at line 39 still tells the model to use salesforce_admin_propose_permission_set, a tool that does not exist.

## `apps/web/lib/mcp-tools/salesforce-admin/grouped-sets.ts`

- **Line 1.**
  - Said: The file covers a set's access rows, resolvePermissionSet, and a whole-set deploy for record types that is refused on apply if the set moved.
  - Does: The file is 40 lines and holds only groupsOf, a query for the groups a set is in. Deploy claims removed; the vendor fact about a group's derived permission set row kept.

## `apps/web/lib/mcp-tools/salesforce-admin/layout-tools.ts`

- **Line 1.**
  - Said: The file reads layouts and proposes changes to one (merged with mergeLayoutChanges, refused if edited since read, profile assignment deployed as a Profile file).
  - Does: It registers only the read tool salesforce_admin_get_layout; nothing proposes or deploys. Header deleted (the rest of it only listed what the read shows).

## `apps/web/lib/mcp-tools/salesforce-admin/permissions.ts`

- **Line 1.**
  - Said: The file proposes a new permission set, more access in an existing set or profile, field access removed (removeFields), and assignments behind a user-access capability.
  - Does: It registers only the read tool salesforce_admin_list_permission_sets. Proposal claims removed; kept that a profile's access hangs from its own permission set.

## `apps/web/lib/mcp-tools/salesforce-admin/picklist-tools.ts`

- **Line 1.**
  - Said: A proposal changes the values and which record types offer them; every part is read whole and written back whole, guarded by a hash, values never deleted.
  - Does: It registers only the read tool salesforce_admin_get_picklist; nothing is written. Write claims removed; kept where a picklist's values live.

## `apps/web/lib/mcp-tools/salesforce-admin/record-type-tools.ts`

- **Line 1.**
  - Said: The file proposes a new record type or a change to one, deployed as a child of its object with profile access as a Profile file; a new permission set can carry record type access via salesforce_admin_propose_permission_set.
  - Does: It registers only the read tool salesforce_admin_get_record_type, and the named proposal tool does not exist. Header deleted (the rest only listed what the read shows).

## `apps/web/lib/mcp-tools/salesforce/client.ts`

- **Line 507.**
  - Said: json() gives compact JSON for the model: one level of indentation, no `attributes`.
  - Does: json() is only JSON.stringify(value, null, 1); it does not remove `attributes`. Callers must have stripped them already (stripAttributes / sfQuery). The comment was deleted.

## `apps/web/lib/mcp-tools/sandbox/index.ts`

- **Line 1.**
  - Said: The file header said sandbox_run_python runs the script "with no network", unconditionally.
  - Does: registerSandboxTools passes { networkShared: features.scriptsNetworkShared } to the script tools, and sandbox/scripts.ts says a run has the worker's network where the organization accepted that (the worker could not isolate a run). The unconditional "no network" claim was dropped from the rewritten header; the conditional rule stays in scripts.ts's header.

## `apps/web/lib/mcp-tools/sharepoint/lists.ts`

- **Line 1.**
  - Said: The file header said changing a list's shape (creating a list or a column) "stays in SharePoint until that grant is offered".
  - Does: apps/web/lib/mcp-tools/sharepoint/list-schema.ts registers sharepoint_create_list, sharepoint_add_list_column and sharepoint_remove_list_column, and scopes.ts gates them on Sites.Manage.All. The false sentence was dropped; the permission fact was kept as a vendor note.

## `apps/web/lib/mcp-tools/sharepoint/tools.test.ts`

- **Line 1399.**
  - Said: "Every registered tool must appear in its namespace's switch."
  - Does: The test only checks tools whose names match a write-verb pattern, and skips the watch tools; read tools are not checked against the switch. The sentence was dropped and the under-gating consequence kept as a security note.
- **Line 1413.**
  - Said: Every non-watch write tool must "land on a write or membership scope".
  - Does: The assertion matches /ReadWrite|Manage/ (Sites.ReadWrite.All or Sites.Manage.All). No membership scope exists in scopes.ts, which says site membership is deliberately not offered. Reworded to "a ReadWrite or Manage scope".

## `apps/web/lib/mcp-tools/test-support/atlassian-sandbox.ts`

- **Line 121.**
  - Said: The ConfluenceAuth doc block sat directly above the JsmAuth doc block and patJsmAuth
  - Does: It describes patConfluenceAuth, which is defined at the end of the file with no comment. The block was moved (comment only) onto patConfluenceAuth.

## `apps/web/lib/mcp-tools/tool-catalog.test.ts`

- **Line 50.**
  - Said: fileshareConnections holds the exposure rows as the data store returns them (snake_case here)
  - Does: The mocked store maps these snake_case rows to camelCase (toolAccess, allowDelete) before answering, so they are not in the store's shape. Deleted.

## `apps/web/lib/mcp-tools/tool-catalog.ts`

- **Line 171.**
  - Said: scopesOf answers in the shape of 'the two readers above'
  - Does: Only jiraScopesFor is above it; jsmGrantScopesFor is below and returns a different shape ({ accountId, scopes } | null, no 'connected'). Deleted.

## `apps/web/lib/mcp-tools/upload-slots.ts`

- **Line 172.**
  - Said: claimPendingUploadSlotByOwner proves ownership by (tenantId, subject) matching the slot's own
  - Does: It calls uploadSlots.claim(uploadId, { subject: context.subject }): only the subject is passed, no tenant id. The rewritten comment says subject only.
- **Line 200.**
  - Said: check_file_upload is scoped by tenant AND subject
  - Does: The handler reads the slot by id (uploadSlots.get(uploadId)) and compares only slot.subject with context.subject; no tenant is checked here. The rewritten comment says subject only.

## `apps/web/lib/mcp-tools/usage-tracking.test.ts`

- **Line 175.**
  - Said: A failure that took ten seconds is the interesting kind (above the assertion on the recorded row for a throw)
  - Does: The assertion checks status, tool and errorSummary only; nothing about duration is set up or asserted. Deleted.

## `apps/web/lib/mcp-tools/usage-tracking.ts`

- **Line 130.**
  - Said: A doc block about logging every tool call (debug on success, warn on failure, names in the sentence) sat on callerOf
  - Does: callerOf only resolves the caller's log attributes; the described behaviour is logToolCall's. The block was moved (comment only) onto logToolCall.
- **Line 163.**
  - Said: In logToolCall: the whole body is defended, and an unresolvable name degrades to the subject rather than taking the line down
  - Does: The body has no try/catch or fallback; a rejection is only swallowed at the two call sites (.catch(() => undefined)), which drops the log line entirely. The false claim was removed, the 'must not affect the tool call' rule kept.

## `apps/web/lib/mcp-tools/webex/index.ts`

- **Line 124.**
  - Said: 'Default and largest page webex_list_rooms hands back per call' on ROOMS_LIMIT_DEFAULT = 30.
  - Does: The default is 30 but the largest is the separate ROOMS_LIMIT_CAP = 100 on the next line; one comment covered two constants with different values. Deleted as a restatement.
- **Line 551.**
  - Said: A doc comment 'The title webex_note_to_self creates — and finds first on every later run.' sat directly above decodeSparkId's own doc comment.
  - Does: The constant it describes (NOTE_TO_SELF_TITLE) is declared about 35 lines further down with no comment; the comment was orphaned above an unrelated function. Deleted.

## `apps/web/lib/mcp-tools/zoom/index.ts`

- **Line 302.**
  - Said: 'Renkei-enforced narrowing, see the header comment.'
  - Does: The file's header comment does not describe scope narrowing. Reference dropped, the reason kept.

## `apps/web/lib/mcp-tools/zoom/zoom-auth.ts`

- **Line 77.**
  - Said: 'See index.ts's original header' for the classic-scope Marketplace nuance.
  - Does: zoom/index.ts's header no longer says anything about scope narrowing or classic-scope apps; the reference points at text that is gone. Reference dropped, the vendor fact kept.

## `apps/web/lib/mcp-tools/zoom/zoom.no-sandbox.test.ts`

- **Line 2.**
  - Said: zoom_get_transcript and zoom_get_meeting_summary bypass ZoomAuth because 'ZoomClient has no injectable transport'.
  - Does: index.ts and zoom-auth.ts construct ZoomClient on the caller's own grant fetcher (the AuthedFetch from resolveZoomAccess is handed to the client), so the client does take an injected transport; the tools bypass ZoomAuth.fetch() for the client's lane limiting and VTT download. The false clause was dropped from the rewritten header.

## `apps/web/lib/mcp-widgets/src/ui.ts`

- **Line 253.**
  - Said: The comment on htmlField credited `markdown.ts` with escaping raw HTML and dropping unsafe link targets.
  - Does: There is no markdown.ts in lib/mcp-widgets/src (the renderers are lib/mcp-tools/{jira,confluence,outlook}/markdown.ts); the file name was dropped and the claim kept as 'the server's own' markup. I did not verify the escaping itself.
- **Line 470.**
  - Said: The comment named the persistence helpers `remember`/`recall`.
  - Does: The functions are `rememberDone` and `recallDone`; the comment now uses those names.

## `apps/web/lib/microsoft-products.ts`

- **Line 29.**
  - Said: The comment on the `logo` field said the company (Microsoft) mark stands in for the directory.
  - Does: The 'enterprise' product sets logo: 'directory', and the comment beside it says explicitly not 'microsoft' because directory.svg is the app's own artwork. The false sentence was deleted.

## `apps/web/lib/monaco/textmate.ts`

- **Line 3.**
  - Said: The file header said `applyTextmateTheme` sets both the highlighter's current theme and Monaco's.
  - Does: applyTextmateTheme only calls highlighter.setTheme and re-registers the token providers; it never sets Monaco's theme (its own comment says Monaco gets the theme from the editor's `theme` prop). The 'sets both' claim was dropped.

## `apps/web/lib/onbase-app.ts`

- **Line 36.**
  - Said: The comment on `idpScopeName` pointed to a file `5_document_management.json`.
  - Does: No such file exists in the repository; the reference was removed. Also in this file's header (line 1, kept as written): RENKEI.md Decision #9 is cited for the two Hyland connectors sharing one shape, but Decision #9 in RENKEI.md is about the Jira MCP server being the first connector module.

## `apps/web/lib/projects/acting.ts`

- **Line 682.**
  - Said: A doc comment directly above withdrawCharter (stacked on top of that function's own doc comment) said: the version being written has its text changed, or a step taken with it (`{ step }`: send, approve, override, sendBack with a note).
  - Does: withdrawCharter only deletes the open draft. The description belongs to changeCharter, the next function down, which had no comment of its own. The misplaced comment was deleted, not moved; the `{ step }` body shape is no longer documented anywhere in the file.

## `apps/web/lib/projects/moving.ts`

- **Line 1.**
  - Said: The header says file-moves.ts starts the moves.
  - Does: No file-moves.ts exists in the repository (only the migration 249-project-file-moves.ts). The reference was dropped.

## `apps/web/lib/projects/projects.ts`

- **Line 308.**
  - Said: startProject refuses people the organization does not know by name.
  - Does: It returns the generic error 'Someone on the list is not in your organization.' without naming anyone. The kept comment drops 'by name'.

## `apps/web/lib/projects/requests.ts`

- **Line 311.**
  - Said: CharterDecision is a version sent to the sponsor, approved, or sent back with a note.
  - Does: The type also has a fourth step, 'override'. The comment only restated the type and was deleted.

## `apps/web/lib/projects/sharepoint.ts`

- **Line 103.**
  - Said: uploadItemPath puts a file's bytes under its own name in the folder, beside a file of that name already there, never over it.
  - Does: The function only builds the Graph item path. Nothing in it prevents an overwrite; that comes from the caller adding conflictBehavior=rename in uploadToFolder (sharepoint-folder.ts). The comment was deleted.

## `apps/web/lib/retry-with-backoff.ts`

- **Line 27.**
  - Said: backoffStrategy doc: 'linear' delay = backoffOffset * attemptNumber; 'exponential' delay = backoffOffset * (2 ^ attemptNumber).
  - Does: With the retry counted from 1, linear is backoffOffset * n and exponential is backoffOffset * 2^(n-1). No single numbering makes both formulas in the comment true. Comment deleted; the correct formula is now on backoffOffset.
- **Line 74.**
  - Said: @throws the original error if it occurs and cannot be retried.
  - Does: The original error is never rethrown: every failure is wrapped in RetryExhaustedError (as lastError); only OperationAbortedError passes through. Comment deleted (it was a what-doc with usage examples).
- **Line 205.**
  - Said: "Check if retry delay would exceed timeout" (and the timeout option: maximum total time including all retries).
  - Does: The check adds the delay to `elapsed` measured before the attempt ran, so the time the failed attempt itself took is not counted; a wait can start that runs past the total timeout (the next loop pass then throws). Comment deleted as a what-comment; code untouched.

## `apps/web/lib/safe-fetch.ts`

- **Line 66.**
  - Said: link-local fe80::/10
  - Does: The test is `lower.startsWith('fe80')`, which covers only fe80::/16; fe90:: to febf:: are in fe80::/10 and are not blocked by this check. Comment kept (tagged) since it names the intended range; reported as a possible gap.
- **Line 68.**
  - Said: IPv4-mapped (addresses are handed to the IPv4 check).
  - Does: The regex matches only the dotted form `::ffff:a.b.c.d`. The WHATWG URL parser serializes a mapped host in hex (`::ffff:7f00:1`), which does not match and falls through to `return false` in this structural check. Plausible gap, not verified by running; the DNS-resolving layer may still catch it.

## `apps/web/lib/security-headers.test.ts`

- **Line 1.**
  - Said: The test covers what security-headers.spec.ts checked against a running server before.
  - Does: apps/web/e2e/security-headers.spec.ts no longer exists; the comment now says 'a browser spec used to check' without the file name. Not a code contradiction, a stale reference.

## `apps/web/lib/security-headers.ts`

- **Line 1.**
  - Said: The create-organization page (app/create-organization/page.tsx) fetches the identity provider's discovery document from the browser, which is why connect-src allows https:.
  - Does: apps/web/app/create-organization/page.tsx does not exist. I kept the reason but dropped the dead file reference; whether any page still makes that browser fetch (and so whether `connect-src https:` is still needed) was not checked.

## `apps/web/lib/session.ts`

- **Line 111.**
  - Said: getSessionById returns null when the session is unknown, expired, idle past the org's timeout, or belongs to a different tenant.
  - Does: The function checks only that the row exists, its expiresAt and its idle time; there is no tenant comparison in it (it calls sessions.find(sessionId) and nothing else filters by tenant). The tenant claim was removed from the comment; the rest was kept under security:/why:.

## `apps/web/lib/setup-secret.ts`

- **Line 40.**
  - Said: SetupSecretProblem: why the environment holds no usable secret, or null when it does.
  - Does: The type is 'unset' | 'short' and has no null; null is only the return of setupSecretProblem(). Comment deleted.

## `apps/web/lib/ui/wizard/pages.tsx`

- **Line 1.**
  - Said: The file comment said the wizard ends by hand-off to the console's session machinery, "see `mintOperatorSession` in ../../gateway/admin-routes.ts".
  - Does: apps/web/lib/gateway/admin-routes.ts does not exist, and `mintOperatorSession` appears nowhere in apps/ or packages/ except this comment. The stale sentence was deleted; the no-session/no-CSRF reasoning was kept under security:.

## `apps/web/lib/upload-executors.ts`

- **Line 221.**
  - Said: The doc comment on driveRefusal said that after a 423 (file locked) "a fresh request is needed because the slot is spent".
  - Does: driveRefusal sets retryable from retryableDriveError, which answers true for a 423, so the slot is given back for another send; the detail text itself tells the person to "send the file again". The false claim was deleted; the 423 vendor fact and the reason for the wording were kept.

## `apps/web/lib/uploads/uploads.ts`

- **Line 56.**
  - Said: A one-line doc comment, "Why a step was refused, as the route answers it.", describing a refusal type.
  - Does: It sat directly above a second doc comment and the `Uploader` type (whose upload it is), not above any refusal type; it was an orphan left behind when the type moved. Deleted.

## `apps/web/lib/usage/image-usage.db.test.ts`

- **Line 150.**
  - Said: Two inline comments (old lines 150 and 177) say other suites' rows "in a shared database" can land in the chat and agent columns, so those are not judged.
  - Does: The file's own header says the suite runs against a database of its own, so the organization-wide totals are this suite's alone. The two statements disagree with each other; which one the code matches was not determined (no test run allowed). Both were kept and tagged why:, nothing deleted.

## `apps/web/lib/usage/image-window.ts`

- **Line 47.**
  - Said: The formatBytes doc comment gave `48 KB` as an example output ("whole numbers where the number is already large").
  - Does: A value under 100 in KB/MB keeps one decimal: formatBytes(48 * 1024) is '48.0 KB' (image-window.test.ts asserts exactly that). Only values of 100 or more drop the decimal. The false example was removed; the other examples were kept.

## `apps/web/lib/util/retry.ts`

- **Line 1.**
  - Said: The file header said it retries on network errors and specific HTTP statuses (429, 503, 504) and gives up on auth errors (401) and other 4xx.
  - Does: defaultIsRetryable retries a network-looking TypeError and any HttpRetryableError whatever its status; it never looks at the status. isTransientHttpStatus (429/503/504) is exported but not used by withRetry, so the status filter exists only if the caller applies it before throwing. The header was deleted (it was otherwise a description of what the code does).

## `apps/web/lib/webhook-intake.ts`

- **Line 34.**
  - Said: WEBHOOK_LIMITS is 'per forwarded client address AND per tenant endpoint ... Keyed by provider + tenant, so one tenant's burst never consumes another's budget.'
  - Does: checkWebhookLimit keys the limiter by `webhooks/${provider}` only (callers pass 'github', 'zoom', 'webex', 'microsoft', 'bitbucket'; checkInboundLimit in lib/inbound-rate-limit.ts adds only the client address). The 6,000/min global ceiling is shared by every tenant of a provider, so one tenant's burst does consume the others' budget. The false claim was removed; the comment now says 'per forwarded client address and per endpoint'. Code left alone.

## `apps/worker-admanager/src/index.ts`

- **Line 1.**
  - Said: The header said this is the only process that decrypts a person's stored ADManager Plus authtoken outside the save path, and listed TOKEN_ENCRYPTION_KEY in the env contract as the key that opens the stored instance credentials.
  - Does: The worker never decrypts. createAdManagerServer always passes resolveTarget the credential parsed from the request body (parseAdManagerCredentials returns the credential or null), so packages/connector-admanager/src/resolve.ts returns it or 'not_connected' and never reaches its read-ciphertext-and-open branch. The comment at server.ts createAdManagerServer says so itself: the delegate opens the credential and this process holds no key. Both false claims were removed from the header.

## `apps/worker-admanager/src/server.ts`

- **Line 1.**
  - Said: The header called `api` a straight decrypt-and-forward and said every API call runs on the person's stored authtoken, which only THIS process decrypts.
  - Does: Same as above: the credential arrives opened in the request (body.credentials) and is forwarded; nothing is decrypted in this process. The decrypt wording was removed; the rest of the trust-boundary text was kept under security:.

## `apps/worker-agents/src/chat-sweep.ts`

- **Line 1.**
  - Said: The header opened with 'Chat hygiene, five sweeps in one module.'
  - Does: The header then describes six (stale-turn janitor, abandoned starts, temporary chats, auto-archive, retention, orphaned grants and keys), and the module runs all six. The count sentence was removed.

## `apps/worker-agents/src/engine.ts`

- **Line 538.**
  - Said: The doc comment above rememberArgsOf described ask_person's arguments: only `message` is required, and a malformed `form` degrades to a message-only question rather than refusing the call.
  - Does: rememberArgsOf parses the remember tool's arguments: it reads only `note` (stripped of tool residue and trimmed) and returns null when the note is empty. There is no `message` or `form` handling in it. The comment looks left behind from an ask_person parser that is no longer at this spot; I deleted it.

## `apps/worker-agents/src/index.ts`

- **Line 1.**
  - Said: The header cited "RENKEI.md Decision #20's pattern" for the third worker process.
  - Does: RENKEI.md exists but contains no "#20" anywhere, so the reference points at nothing findable. The reference was dropped in the rewrite. (A stale pointer rather than a claim about the code.)

## `apps/worker-delegate/src/callers.ts`

- **Line 1.**
  - Said: The header's list of ops that are "never for a worker" names keys/enroll, keys/shred, keys/rotate, keys/delegate, org-key/join, org-key/leave, resource-key/share, resource-key/delete, grant/delete, oauth/exchange and a write git ticket.
  - Does: WEB_ONLY_OPS also holds `keys/revoke-automation`, which the header's list does not mention. The header is incomplete rather than false; left as written apart from tagging (no fact invented).

## `apps/worker-delegate/src/forward.ts`

- **Line 192.**
  - Said: "The two raw ops: a file's bytes in (fileshares write) and OnBase's chunked upload." The file header's op list for fileshares likewise names only `write` as the raw-body op.
  - Does: Three raw-body ops are branched on right under it: fileshares `write`, fileshares `write-part` (streamed piece) and onbase `put-bytes`. The comment was deleted; the header's op list still omits `write-part` (left as it was, since I could not confirm how it is classified).

## `apps/worker-delegate/src/grants.ts`

- **Line 66.**
  - Said: "Refresh ahead of expiry by this much, as every resolver did before." sat directly above `const COMPONENT = 'worker-delegate/grants'`.
  - Does: The comment is about REFRESH_MARGIN_MS on the next line, not COMPONENT. It was moved to a trailing `// why:` comment on the REFRESH_MARGIN_MS line (a block comment above that line makes the verify script report a code difference, because it compares blank-line structure).
- **Line 125.**
  - Said: An orphaned doc comment, stacked above grantOwner's own, described a function giving the grant's person "as log attributes (docs/logging.md): by subject when the request names one, else through the provider account the grant row carries. Cached and total".
  - Does: No such function exists in the file. grantOwner below it returns a subject hash, or the literal string "the holder of account <id>", with no lookup and no cache. The orphan was deleted.
- **Line 130.**
  - Said: grantOwner's comment said a person without a subject is named as "the account holder".
  - Does: The code writes `the holder of account ${accountId ?? '(unknown)'}`. The comment was reworded to match.

## `apps/worker-delegate/src/mcp.ts`

- **Line 200.**
  - Said: probe's comment said it answers "the server's own challenge, else null; 'open' when it needs no token".
  - Does: probe returns { open: boolean; metadataUrl: string | null }; the string 'open' is what discover() returns, not probe. Reworded to name the two fields.

## `apps/worker-delegate/src/providers.ts`

- **Line 412.**
  - Said: The standInViolations comment said `hostAllowed` ignores the stand-in variables "regardless" in production.
  - Does: standInOrigins (used by hostAllowed) honours the stand-ins under NODE_ENV=production whenever e2eDatabaseActive() is true (the browser suite's database). The "ignores them regardless" claim was dropped; the comment on standInOrigins states the real rule.

## `apps/worker-delegate/src/salesforce-soap.ts`

- **Line 1.**
  - Said: The file header said SOAP is allowed only at "the Metadata SOAP endpoint at a pinned version" (and the SOAP_PATH comment named `/services/Soap/m/68.0`).
  - Does: SOAP_PATH is /^\/services\/Soap\/m\/(\d{2,3}\.0)\/?$/: any two- or three-digit API version is accepted and passed into the envelope; nothing pins 68.0. The "pinned version" claim was dropped and 68.0 kept only as an example.

## `apps/worker-fileshares/src/index.ts`

- **Line 1.**
  - Said: This is the only process that decrypts share credentials outside the admin save path; TOKEN_ENCRYPTION_KEY opens the stored share credentials here.
  - Does: index.ts passes only apiKeys to createFileshareServer; the worker uses no encryption key. server.ts takes the credential already opened and attached by the delegate (targetOf / credentialsFromHeader) and never reads a stored one. Claim removed.

## `apps/worker-fileshares/src/server.ts`

- **Line 1.**
  - Said: Every operation runs on the person's own stored credential, which only THIS process decrypts.
  - Does: Nothing is decrypted in this process; the same file's targetOf comment says the delegate (the one process holding a key) opened and attached the credential and that this process never reads a stored credential. Claim removed.

## `apps/worker-mirth/src/index.ts`

- **Line 1.**
  - Said: This is the only process that decrypts a person's stored Mirth credential outside the save path; TOKEN_ENCRYPTION_KEY opens the stored instance credentials.
  - Does: index.ts passes only apiKeys to createMirthServer; server.ts states and implements that the credential arrives with the request, opened by the delegate, and that this process holds no key. Claim removed.

## `apps/worker-mirth/src/server.ts`

- **Line 1.**
  - Said: Every API call runs on the person's stored Mirth credential, which only THIS process decrypts.
  - Does: No decryption here; resolveTarget is given the credential the delegate provided (comment at createMirthServer: 'this process holds no key and never reads a stored one'). Claim removed.

## `apps/worker-mirth/src/sessions.ts`

- **Line 1.**
  - Said: The jar is keyed on `tenantId + instanceId + subject`.
  - Does: keyOf(instanceId, subject) builds the key from instanceId and subject only; no tenant id is part of it. Reworded to 'one jar per instance and subject'.

## `apps/worker-onbase/src/server.test.ts`

- **Line 26.**
  - Said: A doc comment 'Has the Document connector configured, but never connected onbase-admin.' stood above function listen(server).
  - Does: listen() only binds a server to a free local port and returns its URL; the comment was orphaned from whatever it once described. Deleted.

## `apps/worker-onbase/src/sessions.ts`

- **Line 1.**
  - Said: `tenantId + subject` is the identity the session jar is keyed on.
  - Does: keyOf(subject) returns the subject alone; no tenant id is part of the key. Reworded to 'keyed on the subject, not the token'.

## `apps/worker-orchestrator/src/server.ts`

- **Line 260.**
  - Said: A failed store call is "said back with the code a caller may act on (a duplicate's SQLSTATE), no more"
  - Does: The response also carries the error's full message and its `constraint` name. Dropped "no more".

## `apps/worker-sandbox/src/archive.ts`

- **Line 54.**
  - Said: "The last few kilobytes are what says why" (of tar's stderr)
  - Does: stderrOf keeps the FIRST 8,192 bytes of stderr (chunks are pushed only while kept < 8_192) and drops everything after. Comment deleted.

## `apps/worker-sandbox/src/browser-page-script.ts`

- **Line 129.**
  - Said: "a subtree with none of these inside is flattened to one text line"
  - Does: Such a subtree goes through pushText(innerText), which emits one line per visual line, and each of those is further split past TEXT_MAX. Rewritten to "is read as text".

## `apps/worker-sandbox/src/browser.ts`

- **Line 1.**
  - Said: Header: "One context per (tenantId, subject)"
  - Does: sessionKey(target) returns target.subject alone; no tenant id is part of the key. Rewritten to "one context per caller".
- **Line 622.**
  - Said: waitForDomQuiet: "Sampling the element count until two samples agree"
  - Does: The loop returns only after DOM_QUIET_MIN_SAMPLES (4) consecutive equal samples, as the constant's own comment says. Rewritten to "until consecutive samples agree".

## `apps/worker-sandbox/src/kernel-sessions.ts`

- **Line 156.**
  - Said: status(): "The notebook's kernel, when it has a live one."
  - Does: Returns null for a kernel that is alive but still starting (only state === 'ready' answers). Minor; comment rewritten as "invariant: null while the kernel is starting, as when there is none."

## `apps/worker-sandbox/src/lsp-sessions.ts`

- **Line 615.**
  - Said: "Progress, log and telemetry noise the editor does not draw" is dropped before relaying to the editor.
  - Does: Only `telemetry/event` and `$/logTrace` are dropped; `$/progress` and `window/logMessage` are still relayed to the editor. Comment rewritten to "why: telemetry and trace noise the editor does not draw."

## `apps/worker-sandbox/src/previews.ts`

- **Line 103.**
  - Said: portIsFree: "Whether something already listens on the port, from this worker's point of view."
  - Does: Returns the opposite: true when nothing listens (the probe could bind the port on 0.0.0.0), false when the bind fails. Comment rewritten to say it is free when nothing else is bound here.

## `apps/worker-sandbox/src/secrets-store.ts`

- **Line 1.**
  - Said: The passphrase-derived key is one 'that only the in-memory vault (secret-vault.ts) ever holds'.
  - Does: With a key store the vault writes the derived key, sealed, to the shared data disk (secret-key-store.ts) and reads it back on every use. I dropped 'in-memory'.

## `apps/worker-sandbox/src/server.ts`

- **Line 140.**
  - Said: 'index.ts finds it once at boot' (the worker's capabilities); apps/worker-sandbox/src/scripts.test.ts line 79 likewise says the worker raises its umask in index.ts.
  - Does: index.ts only runs sealedBoot and imports worker-main.ts; the capability probing and process.umask(0o077) are in worker-main.ts. I pointed both references at worker-main.ts.

## `apps/worker-sandbox/src/worker-main.ts`

- **Line 222.**
  - Said: A worker with SANDBOX_ORCHESTRATED=1 has 'no shared-instance registration, no container engine'.
  - Does: The flag only skips the instance heartbeat. A DockerClient and ServiceManager are still prepared when orchestrated (the failure message there, and the file header, say such a sandbox runs services on its own Podman engine). I dropped the 'no container engine' claim.

## `apps/worker-sandbox/src/workspace-endpoints.test.ts`

- **Line 1109.**
  - Said: "The words the web app reads to clone the base again (lib/code/checkout.ts)" above an exact-match assertion on 'The base checkout is not ready.'
  - Does: apps/web/lib/code/checkout.ts matches /base checkout is not ready/i on the message: case-insensitive and a substring, so the web app does not depend on the exact sentence the test pins. Minor; comment kept, tagged invariant.

## `apps/worker-sandbox/src/workspace-endpoints.ts`

- **Line 1.**
  - Said: The file header said every workspace verb is "(tenantId, subject)-scoped" and that a workspace is looked up by id under the caller's "(tenantId, subject)".
  - Does: There is no tenantId anywhere in this file or in workspace-store.ts: rows are looked up by subject alone (workspaces().get(target.subject, id)). The rewritten header says "the caller's subject".

## `apps/worker-sandbox/src/workspaces.ts`

- **Line 1340.**
  - Said: In renameWorkspaceFile's catch: "ENOENT - the destination is free, which is what a rename needs."
  - Does: The catch swallows every lstat failure that is not a WorkspacePathError (EACCES, ELOOP, ENOTDIR and so on), not only ENOENT, and goes on to rename. The comment now reads "nothing at the destination is what a rename needs"; the code is untouched.

## `apps/worker/src/connector-handlers.ts`

- **Line 27.**
  - Said: Doc comment explaining that handlers register unconditionally (meant for registerConnectorHandlers).
  - Does: Misplaced, not false: it sits above the BITBUCKET_RECORDED_ONLY_EVENTS constant, not above registerConnectorHandlers. Left in place and tagged why:.

## `apps/worker/src/enqueue.ts`

- **Line 61.**
  - Said: Doc comment describing the enqueue function's swallow-or-throw (`strict`) behaviour, written as that function's documentation.
  - Does: Not a false claim, but misplaced: the comment sits directly above the unrelated CONTENT_FIELDS constant (and its own doc comment), about 55 lines before enqueueKnowledgeEvent. Left in place, reworded to name the function; moving it would be a judgment call for the owner.

## `apps/worker/src/handlers/atlassian-watch.ts`

- **Line 256.**
  - Said: (deleted) 'One idempotent polling round for a watch. Records progress and the new cursor; returns what it did' as a doc comment.
  - Does: It stood above jiraMetadata's own doc comment, far from runWatchSync which it described; it only restated what the file header and the function say, so it was deleted.

## `apps/worker/src/handlers/file-transfers.ts`

- **Line 615.**
  - Said: keptFor returns "null when the file's key will not open".
  - Does: It also returns null when the row holds no sealed session and when the artifact is gone. Incomplete rather than false; the comment was kept as written, with a tag.

## `apps/worker/src/handlers/jira-document.ts`

- **Line 206.**
  - Said: A doc comment describing the fallback label for a field id (humanizeFieldId) sits directly above cleanLabel's own doc comment.
  - Does: It is attached to the wrong function: humanizeFieldId is defined below cleanLabel with no comment. The comment was left in place and now names humanizeFieldId explicitly; moving it would be the proper fix.

## `apps/worker/src/handlers/microsoft-events.ts`

- **Line 1.**
  - Said: The module header said that on a change notification "To Do rows index" while the inbox row publishes mail.received.
  - Does: microsoft-sync.ts never polls a To Do (or calendar) row and indexes nothing; runSubscriptionSync skips such rows. The claim was removed from the rewritten header.
- **Line 96.**
  - Said: The initial backfill is idempotent because "a retry after a partial pass re-runs into upserts".
  - Does: The delta round writes no upserts: it only publishes mail.received events and persists the cursor (the local counter is still named `indexed`). The comment now says only that a retry re-runs the round.

## `apps/worker/src/handlers/microsoft-sync.ts`

- **Line 404.**
  - Said: persistCursor's comment said a NULL cursor on a capped round would "reopen the series next round, purge the index and re-fetch the same head pages forever".
  - Does: A fresh series purges nothing: the round does no ingest, purge or delete (mail is never indexed). The "purge the index" clause was removed; the rest of the reason was kept.

## `apps/worker/src/handlers/repo-host-lite.ts`

- **Line 137.**
  - Said: The old comment on the Bitbucket commit-status read said: failing INPROGRESS, any FAILED status is the conclusion; failing that, one or more SUCCESSFUL statuses (and none pending) is "success".
  - Does: bitbucketConclusion also counts STOPPED as 'failure', and returns 'other' (not success) whenever any status is neither INPROGRESS, FAILED, STOPPED nor SUCCESSFUL. The folding rule was removed from the comment; only the vendor fact and the 'no statuses reads as pending' reason were kept.

## `apps/worker/src/handlers/webex-linked-user.ts`

- **Line 1.**
  - Said: The header pointed to the cross-space forwarded-message search "in webex-forward-context.ts".
  - Does: No apps/worker/src/handlers/webex-forward-context.ts exists; the file reference was dropped and the rest of the sentence kept.

## `apps/worker/src/logger.ts`

- **Line 49.**
  - Said: The doc comment on attachPersistentLogging said "Failure is reported, not fatal: a worker that can log only to stdout still beats one that refuses to start."
  - Does: On the direct-Postgres path a missing or malformed LOG_ENCRYPTION_KEY makes requireLogCipher() throw, and the function prints FATAL and calls process.exit(1). Only a data store that is not ready, an adapter that cannot be built, or a failed table migration is reported and survived. The comment was narrowed to "an adapter that cannot be attached is reported, not fatal"; the code is untouched.

## `apps/worker/src/multistream.test.ts`

- **Line 543.**
  - Said: Trailing comment on the assertion says the backoff is ">=30s" (kept, tagged why:).
  - Does: The assertion only checks row.runAfter > Date.now() + 20_000, i.e. more than 20s. Not false, but the test would pass with a 21s backoff. Also note for whoever runs verify centrally: comment-review.mjs verify reports CODE CHANGED when an own-line comment is deleted from between two code lines (stripping the old comment leaves a blank line that prettier keeps, the deletion leaves none). To reach 0 I left a blank line where 10 such comments were deleted (fabric-operations.test.ts, mail-jobs.ts, webex-windows.ts, index.ts, multistream.test.ts x3, packages/agent-llm/src/context-budget.test.ts x3). No tokens changed. The script's own `apply ... delete` has the same effect.

## `packages/agent-llm/src/contract.ts`

- **Line 291.**
  - Said: isAzureHost: whether a base URL's host is an Azure endpoint (`*.azure.com`).
  - Does: The regex also matches `*.cognitive.microsoft.com` (the inline comment at line 301 says so). The narrower `*.azure.com` claim was dropped in the rewrite; the inline vendor comment keeps both hosts.

## `packages/agent-llm/src/index.ts`

- **Line 1.**
  - Said: Anthropic first; the contract is the part that must not move when OpenAI/Gemini adapters arrive.
  - Does: The package already ships OpenAI adapters (openai.ts, openai-responses.ts) and resolve.ts builds them; only Gemini is absent. Rewritten to 'the contract is the part that must not move when an adapter is added'.

## `packages/agent-llm/src/openai.test.ts`

- **Line 55.**
  - Said: Bearer for OpenAI, api-key for Azure — each side ignores the other's.
  - Does: OpenAiProvider.headers() never sends api-key to an Azure host: isAzureHost(baseUrl) gets Bearer alone, because Azure's gateway fails a request carrying both. The test under the comment is for api.openai.com. Rewritten to the non-Azure fact from openai.ts's module doc (OpenAI reads Bearer, some compatible gateways only api-key, each ignores the other off Azure).

## `packages/agent-llm/src/resolve.ts`

- **Line 257.**
  - Said: Doc comment 'The enabled image generation model `modelConfigId`, or with null the first one the org has. Never a chat model' sits directly above fluxOptionsOf's own doc comment.
  - Does: The function under it is fluxOptionsOf (reads settings.fluxOptions); the text describes resolveImageModel, defined about 25 lines further down. The comment is misplaced, not false. Left in place (moving it was out of scope), tagged invariant and reworded to name resolveImageModel so it reads correctly where it stands; it should be moved onto resolveImageModel.

## `packages/agent-llm/src/test-connection.ts`

- **Line 1.**
  - Said: A gpt-6-astra-1 Azure deployment rejects any request carrying tool definitions unless reasoning_effort is explicitly "none" (repeated in test-connection.test.ts line 197: 'its own default reasoning effort is not "none"').
  - Does: Comment-versus-comment, not comment-versus-code: openai-responses.ts's module doc records that the same deployment answers reasoning_effort "none" with "Unsupported value: 'none'", so no value unlocks tools on chat-completions. Both comments kept as written (vendor facts I cannot verify); one of them is out of date.

## `packages/agents/src/act-approval.ts`

- **Line 53.**
  - Said: "Why a batch waits for a person: an action the agent is not allowed, a locked tool, or the org's policy." (left as it is: the lint rule and the list command both accept it as tagged because it starts with the word Why).
  - Does: Not a false claim, but it is a what-comment that passes the tag check by accident of its first word, and it omits the fourth cause: 'owner' is also returned when ownerDecides is set (an asker on "ask me first"). Flagged for a decision; not edited because it was not in the untagged list.

## `packages/agents/src/memory.ts`

- **Line 1.**
  - Said: Module header: "everything here is plain SQL shared by the engine, the sweep, and the owner-facing web views" (over agent_memories, migration 044).
  - Does: The module holds no SQL: every read and write goes through getDataStore().agents.* (memorySlice, addMemoryEntry, saveMemorySummary, ...). Claim removed.
- **Line 1.**
  - Said: Module header: the owner is read off the agents row, "so the callers' shape (tenant, agent) is unchanged".
  - Does: Every exported function takes only an agentId (or ownerSubject); no caller passes a tenant. Claim removed.
- **Line 230.**
  - Said: "What a run's prompt may carry of the agent's knowledge notes." as a doc comment standing directly above the AGENT_NOTE_SCOPE doc comment.
  - Does: It describes AGENT_NOTES_INJECT_MAX_CHARS, declared 16 lines further down with no comment; where it stood it was attached to nothing (a second doc block followed it). Deleted. Also: the AGENT_NOTE_SCOPE comment named agent-notes.ts as if local; the file is apps/web/lib/agents/agent-notes.ts (path corrected in the comment).
- **Line 264.**
  - Said: renderAgentKnowledgeNotes renders "the agent's OWN knowledge notes (provider 'note' rows this agent wrote via knowledge_create_note; metadata.agentId names it)".
  - Does: It selects by scope: AGENT_NOTE_SCOPE, not by metadata.agentId. The AGENT_NOTE_SCOPE comment a few lines above says the opposite on purpose: agentId is provenance only, and notes written with knowledge_create_note are NOT injected; only the knowledge panel and agent_knowledge_write set the scope. Claim removed.
- **Line 377.**
  - Said: forgetAgentMemory: "every predicate carries both tenant_id and agent_id, so an id belonging to another agent (or another tenant) simply matches nothing".
  - Does: The function takes only agentId, and the store's deleteMemoryEntries filters on agent_id, kind and id only (packages/db/src/store/domains/agents/postgres.ts, around line 585); there is no tenant_id predicate. Rewritten to say the delete is scoped to the agent.

## `packages/agents/src/question-field.ts`

- **Line 8.**
  - Said: QuestionFieldType is used by the ask_person form, "never by a `needsApproval` gate: a gate is a plain approve/deny/comment decision ... so it has no fields of its own".
  - Does: No needsApproval gate exists in the agents code any more (the name survives only in this comment, two old migrations and the Jira approval preview). The sentence described a removed feature and was dropped.

## `packages/agents/src/question-form.ts`

- **Line 1.**
  - Said: Header: the form is "not part of the drafted agent (steps.ts)", `QuestionField` lives in steps.ts, and the form is "built by a step's own reasoning".
  - Does: packages/agents/src/steps.ts no longer exists; QuestionField is imported from ./question-field, and agents have no steps (definition.ts: instructions and tools, no plan). The steps.ts references were removed.

## `packages/agents/src/resolve-time.ts`

- **Line 65.**
  - Said: endOf: "Snap to the last instant of the unit"
  - Does: Sets the wall clock to the last minute of the unit (e.g. 23:59:00.000), not the last instant; the tool description in run-prompts.ts correctly says "last minute". The false claim was removed; the comment now only says it is ignored when atTime is given.

## `packages/agents/src/run-compaction.ts`

- **Line 100.**
  - Said: foldBatches: "The folded turns rendered, in batches each under RUN_FOLD_BATCH_CHARS"
  - Does: A single turn longer than batchChars is clipped to batchChars and then clip() appends " … [N more characters]", so a batch holding it exceeds the limit; the limit is also the batchChars argument, not always RUN_FOLD_BATCH_CHARS. Comment deleted.

## `packages/agents/src/run-prompts.ts`

- **Line 452.**
  - Said: HAND_TO_TEAMMATE_DEF: "The teammate works on its own and answers the person, not this run; nothing it reads or does comes back here."
  - Does: The tool takes reply_to: "me", in which case the run waits and the teammate's answer comes back as this call's result (handOffArgsOf returns replyTo 'me'). The false sentence was dropped from the rewritten comment.

## `packages/agents/src/trigger-filters.ts`

- **Line 392.**
  - Said: The doc comment on matchesFilters said a constrained field whose payload key is missing or non-string fails.
  - Does: That holds only for inclusions. For a field with `negate`, the code does `if (field.negate) continue;`, so the exclusion does not apply and the event passes, as the inline comment and the `negate` doc say. I reworded the comment to point at the positive-establishment rule instead.

## `packages/batch-jobs-store/src/schedules.ts`

- **Line 1.**
  - Said: The header said apps/worker-agents/src/schedule-sweep.ts "does its own raw queries rather than going through a store abstraction".
  - Does: schedule-sweep.ts reads through getDataStore() (scheduleCalendars.find, agents) and holds no raw queries. This is a claim about another file, not about schedules.ts itself. I removed the claim from the rewritten header.

## `packages/capability-registry/src/index.ts`

- **Line 63.**
  - Said: The comment on UserCapabilitySelection called the user's provisioning and their own expose/hide choices "Gates 3 and 4".
  - Does: The file header and the order of checks in createProjection make provisioning gate 4 and the user's expose/hide choices gate 5; gate 3 is the connector's audience (allowedConnectors, which the same interface labels "Gate 3"). The interface also carries roles (gate 2). The mis-numbered comment was deleted; no code was changed.

## `packages/ci-blocks/src/pipeline.ts`

- **Line 595.**
  - Said: The pipelineChecks comment said the checks come "worst first within each kind".
  - Does: The final sort is over the whole list: every fail, then every warn, then every ok, ties in the order added. There is no grouping by kind. The comment was deleted.

## `packages/connector-admanager/src/credentials.ts`

- **Line 1.**
  - Said: The file header said a person's ADManager Plus credential is "sealed at rest with the deployment key".
  - Does: credentials.ts only parses the credential shape; sealing is in user-credentials.ts, which seals under the person's own key (uenc1, @renkei/user-keys) and whose header says it is never under a deployment-wide key. The false claim was removed.

## `packages/connector-admanager/src/index.ts`

- **Line 1.**
  - Said: The package header listed "the Kysely store" among its exports.
  - Does: store.ts goes through getDataStore().adManagerInstances and imports no Kysely. The phrase was dropped with the rest of the export description.

## `packages/connector-admanager/src/resolve.ts`

- **Line 1.**
  - Said: The file header said only the ADManager Plus worker calls this, and that the worker is the only process holding the encryption key.
  - Does: The comment on resolveTarget in the same file says the delegate is the one process that holds a key and attaches the opened credential as `provided`. The two comments disagree; the header's key-holding claim was removed.
- **Line 39.**
  - Said: The resolveTarget comment said a worker given no credential has nothing to open it with and answers `not_connected`.
  - Does: Only `provided === null` answers `not_connected`. With `provided` undefined the function reads the stored ciphertext and opens it itself with openCredentialsForSubject. The comment was narrowed to the null case; the undefined fallback may be a leftover worth a look.

## `packages/connector-admanager/src/store.ts`

- **Line 149.**
  - Said: The readConnectionCiphertext comment said "only the worker decrypts it".
  - Does: resolve.ts says the delegate opens the credential and attaches it to the request, with the worker opening it only as a fallback. The comment was deleted (it also only restated the function otherwise).
- **Line 163.**
  - Said: The ConnectionInput.encryptedCredentials comment said the value is "encryptCredentials output".
  - Does: No encryptCredentials exists in the package; credentials are sealed by sealCredentialsForSubject in user-credentials.ts. The reference was dropped.

## `packages/connector-admanager/src/types.ts`

- **Line 44.**
  - Said: The AdManagerInstanceSettings comment said writing goes through `parse.ts`'s checks.
  - Does: There is no parse.ts in packages/connector-admanager/src. The reference was dropped; the lenient-read reason was kept.

## `packages/connector-atlassian/src/field-screen.ts`

- **Line 78.**
  - Said: The comment on cached() said "`kind` keeps create and edit from colliding".
  - Does: There is no `kind` parameter; cached() takes a `key`, and the callers prefix it with `edit/` or `create/`. The comment was reworded to name the key prefix.

## `packages/connector-atlassian/src/wiki.ts`

- **Line 37.**
  - Said: looksLikeWikiMarkup is 'only used to decide whether conversion is worth attempting; converting ordinary prose is a no-op either way, since none of the rules fire without their markers at the start of a line'.
  - Does: The monospace rule ({{x}} to `x`) is applied to the whole joined text and fires anywhere in a line; a Markdown line starting with '# ' is turned into '1. '. The function is also not called anywhere outside the package barrel and its test. The false sentence was removed.
- **Line 60.**
  - Said: Inside a code block everything is literal.
  - Does: Lines inside {code} are returned untouched, but the MONOSPACE replace runs afterwards over the joined text, so {{x}} inside a code block is still converted to backticks. Comment narrowed to the leading '#' case; possible bug left alone.

## `packages/connector-fileshares/src/backend.ts`

- **Line 60.**
  - Said: (Above interface OpenBackendOptions) 'Open a session for a share with its stored credential. A protocol mismatch between share row and credential document is a typed error here.'
  - Does: The comment sat on the options interface, not on openBackend, and openBackend itself only dispatches on share.protocol; the mismatch check is in openSmbBackend and openSftpBackend (err 'protocol'). The misplaced comment was deleted.

## `packages/connector-fileshares/src/credentials.ts`

- **Line 1.**
  - Said: A person's share credential is sealed at rest with the deployment key.
  - Does: user-credentials.ts in the same package seals and opens it under the person's own key (uenc1, @renkei/user-keys) and states it is never under a deployment-wide key. The claim was removed.

## `packages/connector-fileshares/src/index.ts`

- **Line 1.**
  - Said: The export surface includes 'the Kysely store'.
  - Does: store.ts goes through getDataStore().fileShares and imports no Kysely. The export-surface list was removed with it.

## `packages/connector-fileshares/src/limits.ts`

- **Line 54.**
  - Said: withSessionLimits runs one backend session 'under all three bounds'.
  - Does: It applies two: the lane limiter and the per-share session cap. Timeouts are applied separately by each backend call through withTimeout. The claim was removed; the reason for holding the slot across the callback was kept.

## `packages/connector-fileshares/src/service.ts`

- **Line 1.**
  - Said: The fileshare worker is the only process that decrypts a stored credential.
  - Does: SubjectTarget.credentials (same file) says the delegate opens the credential and attaches it, being the one process that holds a key; resolveConnection only opens a stored one itself when credentials is undefined (in-process callers and tests). The sentence was removed.

## `packages/connector-fileshares/src/store.ts`

- **Line 163.**
  - Said: encryptedCredentials is the output of `encryptCredentials`.
  - Does: No `encryptCredentials` exists in packages/connector-fileshares/src; the sealing function there is sealCredentialsForSubject (user-credentials.ts). Comment deleted.

## `packages/connector-mcp/src/client.ts`

- **Line 279.**
  - Said: listen() returns false when the server offers no such stream (405).
  - Does: Returns false on 404 as well as 405. The rewritten comment now names both statuses.

## `packages/connector-mcp/src/pure.ts`

- **Line 105.**
  - Said: namespacedToolName squeezes `<slug>__<tool>` into the 64 characters model providers allow.
  - Does: Keeps at least one character of the tool name (`Math.max(room, 1)`) and never shortens the slug, so a slug of 62 or more characters gives a name longer than 64. Whether slugs are capped elsewhere was not checked. The rewritten comment states only the vendor limit.

## `packages/connector-microsoft/src/delta.ts`

- **Line 93.**
  - Said: More than MAX_DELTA_PAGES pages in one round means something is wrong upstream.
  - Does: runDeltaRound treats reaching the cap as normal: it returns the unfollowed nextLink as a resumable cursor and no error or warning, and the comment on DeltaRoundOptions describes exactly that. Comment kept, tagged why:, since it is the only stated origin of the number 50.

## `packages/connector-microsoft/src/fetch.ts`

- **Line 38.**
  - Said: GRAPH_BASE_URL comment pointed at e2e/server-env.ts.
  - Does: The file is apps/web/e2e/server-env.ts; the path in the comment was corrected. Not a behavioural contradiction.

## `packages/connector-mirth/src/index.ts`

- **Line 1.**
  - Said: The header listed "the Kysely store" as part of the package's export surface.
  - Does: store.ts imports no kysely and reads and writes through getDataStore().mirthInstances. The export-surface sentence was dropped in the rewrite.

## `packages/connector-mirth/src/resolve.ts`

- **Line 38.**
  - Said: resolveTarget: the credential is what the delegate opened and attached; "a worker given none has nothing to open it with and answers not_connected".
  - Does: Only provided === null answers not_connected. With provided undefined the function reads the stored ciphertext (readConnectionCiphertext) and opens it itself with openCredentialsForSubject. The comment now only says that a null answers not_connected; the undefined fallback path is left for the owner to judge (possible leftover from before the delegate held the key).

## `packages/connector-mistral-ocr/src/client.ts`

- **Line 265.**
  - Said: describeMistralOcrError is "Re-exported for callers building error messages without importing types.ts too."
  - Does: The function is defined in client.ts itself (a switch over error.type), not re-exported from types.ts. Comment deleted.

## `packages/connector-salesforce/src/api.ts`

- **Line 57.**
  - Said: sameOrg: a token response's instance_url that is not the configured org is "refused otherwise".
  - Does: sameOrg only returns a boolean; any refusal is the caller's. Minor; comment deleted.

## `packages/connector-salesforce/src/soql.ts`

- **Line 59.**
  - Said: A doc comment describing checkSelectQuery (one SELECT accepted, top-level LIMIT appended) sits directly above withoutTrailingSemicolons.
  - Does: The function under it only strips trailing semicolons and whitespace; checkSelectQuery is declared further down. Left in place (no comment moved), rewritten to name checkSelectQuery explicitly and keep only the definition of "top level".

## `packages/connector-sandbox/src/charts.ts`

- **Line 10.**
  - Said: "Pure, like the rest of this package: no I/O" (the same wording was in crawl.ts's header).
  - Does: These two modules are pure, but the rest of the package is not (egress-guard.ts resolves DNS, guarded-fetch.ts dials sockets). Kept the claim for the module itself and dropped "like the rest of this package" in both files.
- **Line 66.**
  - Said: ChartRequest.background is `transparent` or a `#rrggbb` color.
  - Does: BACKGROUND_PATTERN accepts 3, 4, 6 or 8 hex digits (so #rgb and alpha forms pass too). Comment now says "a hex color".

## `packages/connector-sandbox/src/crawl.ts`

- **Line 78.**
  - Said: normalizeCrawlUrl gives a URL with "no fragment, and nothing else changed".
  - Does: It returns new URL(raw, base).toString(), which also resolves a relative URL against the base, lower-cases the host, drops a default port, and adds a trailing slash to a bare origin. Comment now says only that the fragment is dropped.

## `packages/connector-sandbox/src/index.ts`

- **Line 10.**
  - Said: The package is "deliberately dependency- and I/O-free" (pure logic only).
  - Does: egress-guard.ts in the same package does DNS lookups (node:dns/promises) and guarded-fetch.ts makes real HTTPS requests (node:https). The claim was removed from the comment.

## `packages/connector-sandbox/src/previews.ts`

- **Line 297.**
  - Said: The doc comment on HOP_BY_HOP_HEADERS said the set holds the per-connection headers "plus the ones each hop sets for itself (host, content-length is recomputed by the sender)".
  - Does: The set holds neither `host` nor `content-length`. `host` is dropped separately inside stripHopByHop; `content-length` is not dropped anywhere in this file and passes through. The false clause was removed from the comment (the `host` fact now sits on stripHopByHop); code untouched.

## `packages/connector-sandbox/src/workspaces.ts`

- **Line 461.**
  - Said: validateGitLogFilter's filter is "bounded, printable, never an option of its own".
  - Does: The validator only checks length and control characters; a filter starting with '-' passes. Whether it can read as an option depends on how the worker passes it to git (not in this batch). Comment deleted as a restatement; worth a look.

## `packages/connector-webex/src/cards.ts`

- **Line 1.**
  - Said: Header: "when the bot is mentioned and ambient classification did not capture anything, it replies with this card".
  - Does: Possibly stale rather than contradicted here: webhooks-manager.ts said the org-bot pair (ambient ingestion + push-card actions) is gone with the bot. The card builder and parser still exist, so the comment was kept (tagged why/security); the owner may want to check whether cards.ts is still used.

## `packages/connector-webex/src/client.ts`

- **Line 385.**
  - Said: listRooms: "see webex-forward-context.ts in the worker".
  - Does: No file named webex-forward-context.ts exists in the repository. The reference was dropped.
- **Line 474.**
  - Said: isRoomMember's membership check is "verified at query time with the bot credential".
  - Does: The method uses whatever credential the client was built with, and verifier.ts / index.ts say no bot exists for reads: membership is asked with the requesting user's own client. The bot-credential claim was dropped.
- **Line 563.**
  - Said: listWebhooks returns "the bot's webhook registrations", and the cap of 100 is far beyond "the two registrations Renkei maintains".
  - Does: webhooks-manager.ts registers one all-spaces messages webhook per user on the user's own OAuth token (USER_SPACES_WEBHOOKS has one entry; its comment said the org-bot pair is gone). Rewritten to speak of the client's credential and no count.
- **Line 602.**
  - Said: getMe is "the bot's own identity, for filtering its own messages out of ingestion".
  - Does: Ingestion is user-scoped with no bot reading anything (index.ts); getMe answers /people/me for whichever credential the client holds. Comment deleted.

## `packages/connector-webex/src/webhooks-manager.ts`

- **Line 1.**
  - Said: Header: "Renkei holds the bot token"; ensureWebexWebhooks (line 151): "Reconcile the bot's webhooks".
  - Does: The same file's USER_SPACES_WEBHOOKS registers on the user's own OAuth token and said the bot pair is gone. Rewritten as "the token"; the word "bot" was dropped from both.

## `packages/connector-zoom/src/index.ts`

- **Line 16.**
  - Said: "Unlike WebEx (bot credential), Zoom ingestion rides per-user OAuth grants".
  - Does: connector-webex/src/index.ts says WebEx ingestion is user-scoped too (each watcher's own webhook and token; no bot reads anything). The "Unlike WebEx (bot credential)" clause was dropped.

## `packages/crypto/src/keys.ts`

- **Line 6.**
  - Said: The module comment said the master has "no fallback to the other keys any more", then in a parenthesis that it is "the same chain the content envelope resolves, so nothing new has to be deployed to turn this on; set the dedicated variable to rotate it independently".
  - Does: userKeyMaster() reads USER_KEY_ENCRYPTION_KEY only and returns MISSING_USER_KEY_MASTER when it is unset; there is no fallback chain. The stale parenthesis was deleted.

## `packages/crypto/src/secretbox.test.ts`

- **Line 97.**
  - Said: "Wrong version" above decrypt('v2.part.part.part', key).
  - Does: v2 is a supported version; decrypt refuses this input because a v2 envelope must have 5 dot-separated parts and this has 4. No unsupported version is tested here. The comment was deleted.

## `packages/crypto/src/secretbox.ts`

- **Line 6.**
  - Said: The header said "Two wire formats".
  - Does: It lists three (v1, v2, v3) and the code handles three. Changed to "three".
- **Line 9.**
  - Said: The header said a v2 envelope's `kid` is "the first 8 hex characters of SHA-256(key bytes)".
  - Does: keyId() derives the 8 hex characters with HKDF-SHA256 under the label 'renkei/key-id/v1' (its own comment says a derivation rather than a bare digest). The header now points to `keyId` instead.

## `packages/db/src/store/domains/activity-logs/types.ts`

- **Line 39.**
  - Said: writer(): 'Memory writes each record as it arrives and agrees with the adapter on null, string, number ... it does not truncate long keys or move oversized values to the blob table'; purgeBefore(): 'memory takes the lowest log ids'.
  - Does: The domain has only postgres.ts (index.ts, postgres.ts, scenarios.ts, types.ts); there is no memory implementation of the store. The memory sentences were dropped.

## `packages/db/src/store/domains/advisory-locks/types.ts`

- **Line 1.**
  - Said: 'memory keeps the held names in an in-process Set, which elects one runner per process — the single-process equivalent.'
  - Does: Only a Postgres implementation exists in the domain; no in-process Set implementation. The sentence was dropped.

## `packages/db/src/store/domains/agent-runs/postgres.ts`

- **Line 37.**
  - Said: A doc comment directly above `const UUID = /^[0-9a-f]{8}-.../i` says 'The trigger payload and the resume note, for the admin audience only on a failed run — a CASE, so content an admin may not see never leaves the database.'
  - Does: UUID is a plain id regex used by handedOnBy; the CASE expressions are FAILED_INITIAL_STATE and FAILED_RESUME_GUIDANCE a few lines below. The text was moved there.
- **Line 172.**
  - Said: 'The oldest run of the group, the same one whichever store answers.'
  - Does: There is one store implementation (Postgres), so 'whichever store answers' refers to a second store that no longer exists. Kept as written under invariant:, since the ordering rule (created_at, id) is real; the wording is stale.

## `packages/db/src/store/domains/agent-runs/types.ts`

- **Line 187.**
  - Said: list(): 'Memory prints the input the way jsonb does (./agents/json.ts); a number written with a fraction like 1.0 prints differently, which no scenario relies on.'
  - Does: There is no memory store in the domain and no ./agents/json.ts beside it. The sentence was dropped.

## `packages/db/src/store/domains/batch-jobs/types.ts`

- **Line 48.**
  - Said: The BatchJobStore header says every transition here is a single guarded UPDATE that resolves to undefined when its guard matched nothing.
  - Does: activate() in batch-jobs/postgres.ts filters on id only, with no status guard; its own comment already says "unguarded". The header's claim was kept as written (now tagged invariant:), so "every" is still loose for that one method.

## `packages/db/src/store/domains/chat-threads/engine-types.ts`

- **Line 144.**
  - Said: The doc block 'Send's write, all or nothing: the turn, its messages in order ... with `link` ... Rejects with 23505 while another turn runs' stood directly above turnForSend (followed by turnForSend's own one-line doc).
  - Does: It describes openTurn (the method with `turn`, `messages`, `link`), which is declared one line further down with no comment; turnForSend only reads. I moved the block (now tagged invariant:) to sit above openTurn and deleted turnForSend's what-only line.

## `packages/db/src/store/domains/knowledge-chunks/types.ts`

- **Line 94.**
  - Said: searchHybrid's lexical arm is a "full-text match of `query`"
  - Does: The lexical input is the field `text` of the `query` argument; there is no string called `query`. A naming slip rather than a false guarantee; the rewritten comment says "the query text".

## `packages/db/src/store/domains/oauth-tokens/types.ts`

- **Line 66.**
  - Said: On rotateRefreshToken: the roles carried forward are those of the subject's newest live browser session, else the presented token's own.
  - Does: packages/db/src/store/domains/oauth-tokens/postgres.ts (around line 116) uses withoutOperator(token.roles ?? []) when there is no live session, so the presented token's roles are carried forward with 'renkei-operator' removed, not as they are. The comment now says 'without the operator role (`withoutOperator`)'. Code untouched.

## `packages/db/src/store/domains/sessions/types.ts`

- **Line 16.**
  - Said: touch: "Move `lastUsedAt` forward; unknown ids are ignored."
  - Does: sessions/postgres.ts touch() sets last_used_at = at unconditionally (no `last_used_at < at` guard, unlike sandboxes.touch), so an earlier `at` moves it back. The 'forward' claim was dropped; the comment now only says unknown ids are ignored.

## `packages/db/src/store/domains/tool-surface/types.ts`

- **Line 7.**
  - Said: The version is formatted by Postgres in the session's time zone and by "memory in UTC (the contract database's zone)", implying a second, in-memory store implementation.
  - Does: No memory data store exists under packages/db/src (no createMemoryDataStore or kind 'memory'); Postgres is the only implementation. I removed the memory clause and kept the Postgres time-zone fact as a vendor: note.

## `packages/db/src/store/remote.ts`

- **Line 402.**
  - Said: dispatchStoreCall gives the same refusal whether the method is unknown, not allowed, or another scope's, so a refusal says nothing about what exists.
  - Does: The refusals share only the class StoreCallRefused; the messages differ by cause ("is not a call a sandbox may make", "the store has no <domain>.<method>", "was asked for a scope this sandbox does not serve", "is the organization's, not a sandbox's, to change"). For an `owned` guard, an id owned by another subject is refused while an id with no row goes through and finds nothing, so a refusal does tell the caller that the row exists. The comment was deleted; code untouched.

## `packages/document-render/src/binary/binary.test.ts`

- **Line 153.**
  - Said: In the test 'keeps the strip data byte for byte': the raster is carried over unchanged, a long run of the original pixels survives.
  - Does: The test slices a 100-byte sample of the original strip data but never looks for it in the output; it only asserts the sample's length is 100 and that the output is longer than the input minus 400 bytes. Nothing checks the strip data byte for byte. The comment was deleted; the test is untouched.

## `packages/document-render/src/pdf.ts`

- **Line 107.**
  - Said: heightOfInlines measures "in the widest font used".
  - Does: It measures in the bold font when any run is bold, otherwise the regular font; a code run's Courier (and its smaller size) is never considered. The comment was reduced to saying it is an estimate for page-break decisions.

## `packages/document-text/src/guards.test.ts`

- **Line 17.**
  - Said: The bomb fixture is "a megabyte of zeros".
  - Does: The fixture is ' '.repeat(1_000_000), a megabyte of spaces. The comment now says "one repeated byte".

## `packages/document-text/src/pdf.test.ts`

- **Line 12.**
  - Said: buildPdf builds "a minimal single-page PDF".
  - Does: buildPdf takes a `pages` parameter (default 1) and builds that many pages. The comment was deleted.

## `packages/document-text/src/types.ts`

- **Line 1.**
  - Said: The file is the package's shared vocabulary with "No logic, no I/O".
  - Does: The file also holds the TextBudget class (push, spent, truncated, toString) and the tidyText function, which are logic. The header comment was deleted.

## `packages/document-text/src/xml.ts`

- **Line 75.**
  - Said: scanXml skips comments, CDATA, processing instructions, DOCTYPE and entity declarations as markup.
  - Does: CDATA is not skipped: its content is passed to handler.onText as literal text (no entity decoding). The comment was rewritten without CDATA in the skipped list.

## `packages/email-sanitizer/scripts/cleaner-library/cleaner-globals.d.ts`

- **Line 1.**
  - Said: The header says this file, the JSON literal in src/scripts/run.ts and CLEANER_TYPES stay identical, and that cleaner-types.test.ts fails if they drift.
  - Does: This file still declares CleanerTask (kind 'task') and 'task' in CleanerItem and CleanerEmail.kind, while run.ts has CleanerScriptKind = 'msg' | 'evt' (tasks left with migration 137). apps/web/lib/email-sanitizer/cleaner-types.ts has no 'task' either, and the test only checks field names and a few declaration strings, so it does not catch this. Comments kept, since they state the intended rule; the declarations were left alone.

## `packages/email-sanitizer/scripts/verify-cleaner-library.ts`

- **Line 46.**
  - Said: isCase gives "a parsed case file, or a clear error naming the file that is wrong".
  - Does: isCase is a boolean type guard and throws nothing; the error naming the file is thrown by loadCases. Comment deleted. Not a comment, but in the same file: isKind accepts 'task' while narrowing to CleanerScriptKind, which is only 'msg' | 'evt'. Code left alone.

## `packages/email-sanitizer/src/persistence/similarity.ts`

- **Line 1.**
  - Said: The header said the module reads `knowledge_chunks` directly with a raw SQL query.
  - Does: It calls getDataStore().knowledgeChunks.nearestDistance(...) and holds no SQL. I removed the false claim and kept the reason for not using the @renkei/knowledge search API.

## `packages/email-sanitizer/src/scripts/run.test.ts`

- **Line 58.**
  - Said: "Well under a second: the interrupt fired, nothing waited it out."
  - Does: The assertion is expect(Date.now() - started).toBeLessThan(3_000), a three-second ceiling. I dropped the "well under a second" claim and kept the reason.

## `packages/gates/src/acl.ts`

- **Line 82.**
  - Said: `unverified` is "counted per provider, not per candidate".
  - Does: verifyCandidates adds 1 per candidate whose provider had not answered, so the number is a candidate count. Only whether a ref was answered is decided per provider. I reworded the comment to say that.

## `packages/knowledge/src/chunking.test.ts`

- **Line 225.**
  - Said: In 'stores a list the author supplied...': "the mock resolver records nothing, and an explicit extractor is not consulted either".
  - Does: The test passes no extractor at all (keywords is the supplied list), and `seen` is never wired to anything, so expect(seen).toEqual([]) is vacuous and proves nothing about an extractor not being asked. The claim was removed; the test's assertion gap is left as is.

## `packages/knowledge/src/chunking.ts`

- **Line 215.**
  - Said: ingestObjectChunks: "Each chunk's metadata carries `chunk`/`chunkCount`".
  - Does: Only rows of a multi-chunk object get chunk/chunkCount (pieces.length > 1); a single-chunk row keeps the object's metadata untouched. The rewritten comment says multi-chunk only.

## `packages/knowledge/src/index.ts`

- **Line 151.**
  - Said: KnowledgeSearchResult.weak: candidates beyond maxDistance are "dropped before the gate (never verified, never disclosed) and counted".
  - Does: searchKnowledge passes weakRows through verifyCandidates (a second gate call with its own budgetMs) and counts only the allowed ones; the inline comment further down says the same. The "never verified" claim was removed from the rewritten comment.

## `packages/knowledge/src/metadata-filter.ts`

- **Line 1.**
  - Said: Header: "Only the COMPILATION is ours ... The web app parses; this compiles", and "A bare word is NOT handled here ... the caller lifts those out".
  - Does: The module does not compile anything: compileMetadataFilter is re-exported from @renkei/db (the comment on the re-export says the compiler moved there). splitQuery in this same module is what lifts the bare `$message` words out. Both false claims were dropped from the rewritten header.

## `packages/knowledge/src/search-filters.test.ts`

- **Line 1.**
  - Said: The query returns only `overfetch` (≈2k) rows.
  - Does: searchKnowledge uses overfetch = min(60, max(4k, k+16)); the same test file asserts 21 for k = 5. The "≈2k" was removed.

## `packages/provider-grants/src/fake-oauth.test.ts`

- **Line 14.**
  - Said: `database`: undefined for a deployment's; 'suite' for the browser suite's own
  - Does: withStore takes three values: undefined clears RENKEI_E2E and DATABASE_URL altogether, 'deployment' sets RENKEI_E2E=1 on a deployment-named database, 'suite' sets it on renkei_e2e_w0. The comment does not mention the 'deployment' case; left as written (tagged), since it is imprecise rather than false.

## `packages/provider-grants/src/github.ts`

- **Line 1.**
  - Said: narrowing is described in github-scopes.ts (read as a sibling file of the adapter)
  - Does: No github-scopes.ts exists in packages/provider-grants/src; the file is apps/web/lib/github-scopes.ts. The reference was corrected to that path in the comment.

## `packages/provider-grants/src/salesforce.ts`

- **Line 1.**
  - Said: The grant records an hour (SESSION_SECONDS)
  - Does: The constant is named SALESFORCE_SESSION_SECONDS (3600); the comment now uses the real name.

## `packages/queue/src/memory.test.ts`

- **Line 1.**
  - Said: postgres.ts's claim query is verified against a live database by the manual checklist in DEPLOYMENT.md
  - Does: DEPLOYMENT.md exists but holds no such checklist for the claim query (only a prose description of FOR UPDATE SKIP LOCKED near line 865 and a 'Security Checklist'); the claim was dropped from the comment. A stale doc reference, not a code contradiction.

## `packages/queue/src/postgres.ts`

- **Line 1.**
  - Said: Module header: on the memory data store the same calls run in-process.
  - Does: AGENTS.md states the data store has one Postgres implementation (getDataStore() is the Postgres store everywhere); no memory data store is referenced by this file. Sentence removed as stale.

## `packages/redaction/src/apply.test.ts`

- **Line 1.**
  - Said: File header: the token must not be stable across tenants.
  - Does: The test only shows tokens differ under two redaction keys (two deployments); nothing scopes tokens per tenant. Reworded to 'must not be the same under another redaction key'.

## `packages/redaction/src/detect.ts`

- **Line 338.**
  - Said: On detect(): where two detectors claim overlapping text the longer match wins, and ties go to the first found.
  - Does: Candidates are sorted by start, then by priority (LABELLED > SHAPED > WEAK), then by length; the earliest start wins outright, and at the same start priority beats length. Push order no longer decides anything (the priority comment in the same file says so). The false claim was removed; the 'ordered and non-overlapping' invariant and the MRN-over-card reason were kept.

## `packages/redaction/src/pseudonym.ts`

- **Line 1.**
  - Said: Module header: tokens are additionally scoped per tenant, so the same number appearing in two organisations does not visibly match.
  - Does: The HMAC input is only label + NUL + normalised value, keyed by one key derived from the deployment's TOKEN_ENCRYPTION_KEY; both callers (apps/web/app/api/mcp/[transport]/route.ts and apps/web/lib/chat/outbound-redaction.ts) build one process-wide key with no org in it. The same identifier gets the same token in every organisation of a deployment. Claim removed from the comment; this may be a real gap worth a look.
- **Line 5.**
  - Said: Examples show the token as `[MRN-2b91c4]` (six hex characters), in the header and on Pseudonymizer.anonymize.
  - Does: TOKEN_HEX is 8, so tokens carry eight hex characters (the detect.ts TOKEN regex and the tests expect {8}). Examples changed to an eight-character token.
- **Line 53.**
  - Said: Pseudonymizer.mask example: `***-**-6789`.
  - Does: mask() strips every non-alphanumeric character and returns up to 12 asterisks plus the last four, so an SSN comes back as `*****6789` with no dashes. The example was dropped from the comment.

## `packages/sandbox-client/src/index.ts`

- **Line 1.**
  - Said: The file header named the feature check as `sandboxFeatures(tenantId)`.
  - Does: `sandboxFeatures()` takes no argument. The rewritten header names it without the parameter.
- **Line 679.**
  - Said: The comment on WireBrowserStep called this a "dependency-free package" that therefore spells the shape out rather than importing it.
  - Does: The package depends on @renkei/db, @renkei/guards and @renkei/settings (package.json), and index.ts imports two of them. Rewritten to "so this package needs no import for it".
- **Line 931.**
  - Said: A doc comment beginning "Start a clone..." describes `sbWorkspaceClone`.
  - Does: It sits directly above the doc comment of the `GitProxy` interface, not above `sbWorkspaceClone`, which follows the interface with no comment. Kept in place, tagged, and reworded to name `sbWorkspaceClone` explicitly (now at line 928); moving it would need a code-adjacent edit outside this task.
- **Line 2684.**
  - Said: A doc comment directly above `WireScriptInput` said it is the one shared mapping from a client error to a model-facing refusal.
  - Does: That describes `clientFailure`, defined about 130 lines further down; `WireScriptInput` is a plain wire type. The stranded comment was deleted; the file header still states the fact about `clientFailure`.

## `packages/sandbox-client/src/routing.ts`

- **Line 520.**
  - Said: A doc comment 'What the orchestrator says of itself: which provider is in force, or why none is' sat directly above the doc comment of SandboxImageStatus.
  - Does: The declaration under it is SandboxImageStatus (the disk image's preparation), not the orchestrator's status; the comment belonged to SandboxOrchestratorStatus further down. Deleted as misplaced.

## `packages/sandbox-client/src/slashes.ts`

- **Line 1.**
  - Said: Trailing slashes are stripped with a loop, not /\/+$/, because that expression backtracks on a long run of slashes and these values come from outside.
  - Does: withoutTrailingSlashes itself matches the comment, but routing.ts in the same package still strips instance addresses with .replace(/\/+$/, '') in reachableUrl and firstAddress (addresses read from sandbox_instances). Comment kept; code left alone.

## `packages/sandbox-orchestrator/src/azure-provider.ts`

- **Line 476.**
  - Said: 'The real client: the SDK and the identity library, loaded only here so a Docker deployment never loads either' sat above the AzureIdentity interface.
  - Does: AzureIdentity is a plain interface of three strings and loads nothing; the same comment appears again, correctly, above createAzureSandboxClient. The stray copy was deleted. Not a comment issue but seen beside it: AzureClientConfig is declared twice in this file (about lines 466 and 515), the second repeating region and endpoint and adding identity and staticToken; left alone.

## `packages/sandbox-orchestrator/src/orchestrator.ts`

- **Line 1.**
  - Said: File header: 'an eviction frees the machine, never the work — and a sandbox is only removed once its archive is written.'
  - Does: Without options.archives, evict() calls destroy() directly and the work is lost (the archives option's own comment says so); remove() also deletes the sandbox and its archive. The header was rewritten to say this holds where archives are kept.
- **Line 664.**
  - Said: recover(): a sandbox that was being suspended or resumed is whatever it now is; one that was being made or removed is removed.
  - Does: Incomplete rather than false: a row abandoned while 'archiving' is also set to whatever the provider says, and a suspending/resuming/archiving row whose machine is gone or failed is destroyed and marked deleted. Comment kept as written (tagged invariant).
- **Line 807.**
  - Said: evict(): 'True when this call evicted it.'
  - Does: evict returns 'evicted' | 'archived' | 'skipped', not a boolean. The sentence was removed.
- **Line 1017.**
  - Said: Not a comment but a log message in sweep(): 'it was archived and removed' for a sandbox made by another release.
  - Does: The message is logged for outcome 'evicted' too, which is the path where the machine was already gone and no archive was written. Code left alone; reported only.

## `packages/settings/src/index.ts`

- **Line 326.**
  - Said: OrgSettings.logRetentionDays: the sweep deletes through each row's tenantId attribute, so one org's dial only purges that org's rows (while the logLevel comment beside it said logRetentionDays resolves tenant disagreement by 'the more permissive request wins').
  - Does: The two comments contradicted each other, and the deployment is single-organization now (see getKeyDomain: tenants were removed by a migration). The sweep is not in this file, so neither claim could be checked here; the per-tenant sentences were dropped and the retention meaning and the reason 0 is opt-in were kept.
- **Line 337.**
  - Said: OrgSettings.logLevel: the effective level applied at runtime is the MOST VERBOSE level any tenant has asked for (getEffectiveLogLevel / watchLogLevel), the same 'more permissive request wins' choice logRetentionDays makes when tenants disagree.
  - Does: getEffectiveLogLevel (packages/settings/src/log-level-sync.ts) returns the one organization's stored logLevel (or null when the read fails); nothing compares levels across tenants. LOG_LEVEL_RANK is not used for it in this package. The claim was removed from the comment.

## `packages/tool-outcomes/src/tool-connector.ts`

- **Line 19.**
  - Said: EXACT holds 'exact names that carry no connector prefix at all'.
  - Does: EXACT includes `jira_connect`, which carries the `jira_` prefix (and would resolve to the same key through PREFIXES). Comment deleted as a restatement.
- **Line 25.**
  - Said: `web_search` is listed exactly 'so it can never fall through to the `webex_` prefix'.
  - Does: `web_search` does not start with `webex_`, so startsWith could never match it; without the EXACT entry it would simply return null (unknown namespace). The webex claim was removed, the unknown-namespace reason kept.
- **Line 38.**
  - Said: PREFIXES is 'longest prefix first, so `jsm_ops_` never falls through to a shorter match'.
  - Does: The list has no `jsm_ops_` entry at all (only `jsm_`), and it is not sorted by length; only overlapping pairs (jira_admin_/jira_, salesforce_admin_/salesforce_, onbase_admin_/onbase_) put the longer first. Comment rewritten to the overlapping-pairs rule; the `jsm_ops_` claim removed.

## `packages/ui/src/ask.ts`

- **Line 30.**
  - Said: askChat 'answers whether there was a chat to offer it to'.
  - Does: It also returns false when there is a chat but the trimmed question is empty (`if (!ask || !text) return false`). That sentence was dropped; the 'lands in the message box, nothing is sent' rule kept.

## `packages/ui/src/chart.model.ts`

- **Line 78.**
  - Said: valueExtent: 'bars and areas grow from zero, so zero is always in'.
  - Does: Zero is forced into the extent only when `options.stacked` or `options.fromZero` is set; with neither, the extent is the data's own min and max. The claim holds only if every bar/area caller passes fromZero (not checked, callers are outside the batch). Comment kept, tagged invariant.
- **Line 294.**
  - Said: LABEL_CHAR_WIDTH is 'roughly how wide a label is drawn at the axis's text size'.
  - Does: It is a per-character width: labelEvery multiplies it by the longest name's length (`longest * LABEL_CHAR_WIDTH + 12`). Comment reworded to say one character.

## `packages/user-keys/src/resource-keys.db.test.ts`

- **Line 418.**
  - Said: After a shred, a box sealed to the shredded person's public key would be inert anyway; none is left.
  - Does: The assertion under it only checks that sealToPublicKey still returns a string starting with 'sbox1:'; it does not show that the box is inert or that none is left (the previous line's empty holder list covers the latter). Comment kept with a why: tag; line number is approximate after edits.

## `packages/user-keys/src/rewrap.ts`

- **Line 27.**
  - Said: The header lists the targets without an AAD purpose that --aad mode leaves alone as sandbox secrets, registry credentials and VAPID.
  - Does: REWRAP_TARGETS also gives no `aad` to mcp_servers.encrypted_client_secret and delegate_signing_keys.sealed_private_key, so --aad mode skips those two as well. The list is incomplete rather than false; I left the comment's wording as it was (tagged only).

## `packages/user-prefs/src/prefs.ts`

- **Line 57.**
  - Said: The doc on AgentNotificationOverride (and the one on OverridableEvent, old line 72) said an agent can be overridden on 'the same five' events / 'the five keys'.
  - Does: The interface has six keys: runStarted, runFinished, runFailed, agentEditedByOthers, approvalNeeded, questionAsked. The 'five' claim was dropped in the rewrite; the OverridableEvent comment was deleted.

## `packages/voice/src/azure-speech.ts`

- **Line 50.**
  - Said: An orphaned doc comment 'MP3 at 24 kHz: every browser plays it, and a sentence is a few KB' stood alone above stripTrailingSlashes' own comment.
  - Does: It describes AZURE_OUTPUT_FORMAT, declared after stripTrailingSlashes. Moved onto that constant as a why: comment (comment-only move).
- **Line 190.**
  - Said: parseAzureVoice: 'Rows without a short name are skipped.'
  - Does: Rows without a ShortName or without a Locale both return null. Comment deleted.

## `packages/voice/src/config.ts`

- **Line 42.**
  - Said: DEFAULT_VOICE_LOCALE / DEFAULT_AZURE_VOICE are 'what an unconfigured org falls back to when a field is blank'.
  - Does: parseVoiceConfig returns null for an unconfigured org (no region/endpoint or no key); the defaults fill a blank defaultVoice/defaultLocale on an org that IS configured. Comment deleted.

## `packages/worker-kit/src/http.ts`

- **Line 47.**
  - Said: A doc comment describing matchApiKey (which configured key the request presented, constant-time comparison, the key never travels further) sat directly above bearerToken, stacked on bearerToken's own doc comment.
  - Does: bearerToken only parses the Authorization header; the comparison is in matchApiKey further down. The comment was moved onto matchApiKey as a security: comment (comment-only move; verify reports code unchanged).
- **Line 214.**
  - Said: The doc on createJsonRpcServer said `handlers` is the only connector-specific input, and described the surface as GET /health then a bearer-checked POST /v1/<op>.
  - Does: The options also take connector-specific rawHandlers, fallback, allowOp, onForbidden, maxBodyBytes, sendError and openPrefixes, and openPrefixes paths are served before the bearer check with any method. The comment was deleted (it only restated the code otherwise).

## `packages/worker-loop/src/index.ts`

- **Line 101.**
  - Said: claimTimeoutMs doc (and the warn log in claim()): a message that a late, abandoned claim yields is handed back untouched (release).
  - Does: claim() only calls deps.release when it is provided (`if (deps.release) await deps.release(late)`); release is optional, so without it the late message is logged as 'handed back untouched' but stays claimed until its lease lapses. Comment kept as written (tagged invariant); code and log untouched.
- **Line 473.**
  - Said: LoopWake is 'the memory data store's queue notify (@renkei/db's QueueSignal)'.
  - Does: There is no memory data store: QueueSignal (packages/db/src/store/signals.ts) is an in-process signal beside the Postgres store. The word 'memory' was dropped in the rewrite; the rest was kept.

## `scripts/audit/comment-review.mjs`

- - Said: Not a comment contradiction, a note on the verify step: it promises to flag only code differences.
  - Does: It also flags a deleted doc comment on an interface member or statement that follows another line with no blank between them: stripping the comment from HEAD leaves a whitespace-only line that prettier keeps as a blank, so the file reads as 'code changed'. In salesforce-form.model.ts (1 place) and tool-setup.model.ts (6 places) I therefore kept seven borderline 'what' comments, tagged (disabledTools, groupOf, group, byProduct, checked, all, open), instead of deleting them. They can go if verify is made blank-line tolerant.
- **Line 124.**
  - Said: Not a comment contradiction but a tool limit worth knowing: `verify` is meant to report only code differences.
  - Does: It replaces each comment with nothing but leaves its line, so deleting an own-line comment that sat directly between two code lines (an interface field's doc, a statement's lead-in) reads as CODE CHANGED though only a blank line differs. To get 0, I left one blank line where such a comment was deleted, at 10 places: apps/web/lib/code/delegate.ts (5), host-variables.ts (1), host-variables.test.ts (1), local/machine.test.ts (1), local/origin-host.ts (2). A separate comparison ignoring blank lines confirmed the code was identical before that.

## `tools/idp/src/idp.ts`

- **Line 22.**
  - Said: The binding is the one the web app uses in lib/tenant-operations.ts.
  - Does: The file is apps/web/lib/tenant-operations.ts (it does define the same OIDC_SECRET_AAD); the path in the comment was corrected.
- **Line 140.**
  - Said: Sign-in fetches the issuer's discovery document 'only over public https'.
  - Does: assertIssuer under it checks only that the value parses as a URL with protocol https:; nothing checks that the host is public. The comment describes sign-in, not this function, so it was kept (tagged why) with its wording unchanged.
