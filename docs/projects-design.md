# Projects — design

Written 2026-12-13, with stage 2, and brought up to date with each stage
since. All six stages are code; tickets on a deliverable came after
them, the first step of tying a project to Jira and SharePoint.

## What a project is

A project is a piece of work with an end: a plan of milestones, the
deliverables under each, and the people working through it — some of whom,
later, bring bots in to help. It is the place where that work is tracked:
who has what, what is next, what is late, and what the people around the
project were told.

It is not a space. A **space** (what used to be called a chat project, or a
code project) is shared context for chats: instructions, files and memory.
A **project** is a plan and the people on it. Stage 1 renamed the old
"projects" to spaces everywhere — tables, routes, tool names, the sandbox's
keys, the audit trail — so the word was free for this.

It is not Jira either. A team whose work lives in Jira keeps it there, and
the Jira Admin connector (`docs/project-management-design.md`) takes the
legwork around it. Projects are for work with no Jira space, and for the
people around a project — a sponsor, a client lead — who would never open
one. Where a deliverable's work is tracked in Jira or Service Management,
the deliverable is tied to those tickets and shows them ("Tickets",
below); the plan stays here and the tickets stay there.

## Roles

Five, one per person per project (`apps/web/lib/projects/roles.ts`; the
routes refuse by these rules and the screens offer by them):

|                                           | Follower | Stakeholder | Contributor | Product owner | Project manager |
| ----------------------------------------- | -------- | ----------- | ----------- | ------------- | --------------- |
| See the plan and who is on it             | ✓        | ✓           | ✓           | ✓             | ✓               |
| Ask the assistant, and raise an ask       | ✓        | ✓           | ✓           | ✓             | ✓               |
| Read risks, the charter and files         |          | ✓           | ✓           | ✓             | ✓               |
| Vote on decisions                         |          | ✓ (context) | ✓           | ✓             | ✓               |
| Keep their own deliverables up to date    |          |             | ✓           | ✓             | ✓               |
| Take a deliverable nobody has             |          |             | ✓           | ✓             | ✓               |
| Change milestones, dates and who has what |          |             |             | ✓             | ✓               |
| Add people and change roles               |          |             |             |               | ✓               |

- Whoever starts a project is its project manager. A project always has
  one: the last cannot leave or step down until someone else is one.
- Anyone may leave. Their deliverables go back to being nobody's.
- A stakeholder follows along and changes nothing. From stage 5 they can
  ask about the project and send a _request_; they never hand out work.
  A sponsor is a stakeholder who approves the charter, not a role of its own.
- A project is private, or **public** (`projects.visibility`; its
  manager's switch on People): anyone in the organization finds a
  public one on the Projects page and follows it. A **follower** is
  like a stakeholder who does not vote and reads less: the Overview,
  the plan, updates, the FAQ and decisions. Anything more, and the
  manager makes them a stakeholder.
- People are the organization's own: someone is added from the directory,
  so nobody is on a project who cannot sign in to see it.
- A bot has no role. It comes in with a person, does on the project what
  that person may, and leaves when they do ("Bots", below).

## What is stored, and what is read off the plan

Migration 239, behind `getDataStore().projects`:

- `projects` — name, goal, the day it needs to be done, who started it.
- `project_members` — who, in which role, a few words on what they are
  there for, and who added them.
- `project_milestones` — the plan's steps in order, each with a day and
  the moment it was marked done.
- `project_deliverables` — the work under a milestone: whose it is, when
  it is due (its milestone's day when it has none of its own), and one of
  not started, in progress, blocked, in review, done. A blocked one says
  what is in the way (migration 258; "Order, and blocked work", below).
- `project_requests` and `project_files` (migration 244), and
  `chats.project_id` for a chat about a project ("Asking, requests and
  files", below).
- `project_deliverable_tickets` (migration 247) — the keys of the Jira
  and Service Management tickets a deliverable is tied to ("Tickets",
  below).
- `project_sharepoint_folders` and `project_sharepoint_files` (migration 248) — the SharePoint folder a project keeps its files in, and the
  files it keeps there ("Asking, requests and files", below).
  `project_files.move_transfer_id` (migration 249) names the transfer
  carrying a library file there, and migration 250 adds what a
  SharePoint file is about (title, description, tags).
- `project_updates` (migration 245) — the updates posted to the project
  and the one draft of the next ("Updates", below).
- `project_bots` (migration 242) — the bots on a project, who brought
  each in and what it is there for (`focus`, migration 243); a
  deliverable names the bot it was handed to; `project_bot_asks` keeps
  what a bot was asked for on a deliverable; and `project_members.bots_lead`
  (243) is a person's rule that their bots take their work.

How a project is going is **not** stored. Planning, on track, needs
attention or done; which milestone is next; how far along it is; the
sentences under "Where things stand"; and what "Needs attention" lists are
all worked out from the plan against today, each time it is shown
(`apps/web/lib/projects/plan.ts`). A status nobody has to remember to
update cannot be out of date.

Days are calendar days, stored as `YYYY-MM-DD` text, so a due day is the
same day in every zone.

Names, goals and dates are plain, as a space's name is. What people write
about a project at length is sealed under the project's own key: the
charter, the note a charter or a deliverable is sent back with, what
done looks like for a deliverable, and what a bot was asked. Its files and chats will be too
(stage 5).

## The project key

A project has a resource key of kind `project`
(`docs/delegate-key-design.md`), minted when the project is started and
wrapped for each person on it (`lib/projects/project-keys.ts`). Being on
the project is what shares it: there is no grant row, the wrapping
follows `project_members`. A person is added by whoever is at the
keyboard, so their wrapping is made from that person's own and the
project's owner need not be around. Taking a person off forgets their
wrapping; deleting the project deletes the key. If the person who started
the project leaves, the project (and so whose key is opened when a
wrapping has to be healed) becomes a remaining project manager's.

When the key does not open for someone — they have not finished setting
up their own key, or theirs has to be healed and the owner is away — the
plan still shows, the sealed parts say they are locked, and writes that
would need sealing are refused rather than stored plain.

## The charter

A charter says why the project exists, what done looks like, what is in
and out of scope, who decides what, and the risks. It is written in
versions (`project_charters`): a version is a draft, then waits for the
sponsors, then is approved. The charter in force is the highest approved
version, and one version is open at a time.

A **sponsor** is a person on the project, in any role, named by the
project manager (a mark on their membership); it is not a fifth role. A
project can have several, and says how many of them a charter needs
(`projects.charter_approval`): any one (the default), more than half, or
all. Each sponsor's yes is recorded while a version waits, and the
version is in force the moment there are enough; any sponsor can send it
back with a note instead, which makes it a draft again and forgets the
yeses. The project manager can approve on the sponsors' behalf, for a
sponsor who has agreed but does not use the app; the history says so.

The project manager or product owner writes the first charter. Once one
is in force, anyone on the project, stakeholders included, may suggest a
change, saying in a line what it changes. Its history is read off the
versions.

## Sign-off

Done means signed off. A deliverable's owner (or whoever changes the
plan) hands it in for a look; the product owner signs it off, which makes
it done on the plan, or sends it back with a note saying what is missing.
A project with no product owner is signed off by its project manager.
Nobody else can set a deliverable to done, or open a done one again.

Each deliverable has a page (`/projects/[id]/deliverables/[id]`) with
what done looks like as a list its owner ticks off, who signs it off, and
the step it is at.

## Tickets

A deliverable can be tied to the Jira and Service Management tickets its
work is tracked in, up to twenty (`lib/projects/tickets.ts`). Whoever
changes the plan, or the deliverable's owner (and the bot it was handed
to, `project_deliverable_ticket`), ties one by its key or a pasted link
and takes it off again. Only the key is kept, plain: a key is the
handle, as a name is.

A ticket's title and status are Jira's, read each time the deliverable's
page is opened, as the person looking (`ticket-cards.ts`): on their own
Jira connection, else an organization account open to them
(`docs/organization-accounts.md`). Someone with neither sees the keys
alone and is pointed at Connectors; a ticket Jira will not show them
shows as its key. The project never shows a person what Jira would not.
The Plan names a deliverable's tickets beside it, without asking Jira.

A ticket only shows. Its status never moves the deliverable, and tying
or untying one changes nothing in Jira: done is still a sign-off.

Left for later: making a ticket from a deliverable, the customer-portal
link for a Service Management ticket, and tickets in the weekly update.

## Bots

A bot contributes the way its person does. Anyone who does work on a
project (everyone but a stakeholder) brings in bots of their own from
the People tab, each with a few words on what it is there for (its
focus). A bot has no role of its own: on the project it may do what its
person may, as them, and its person stays answerable. A person who
leaves takes their bots with them; they or the project manager take a
bot off.

**Work is always given to a person.** The project manager assigns a
deliverable to someone, and that someone is accountable for it. Once it
is theirs, they hand it to one of their bots on the deliverable's page
("Handed to"), or keep the rule _My bots take the lead_ on the People
tab (`project_members.bots_lead`): then a deliverable that becomes
theirs goes to their bot at once. With several bots a model picks the
one whose focus suits the work, or none (`lead-bot.ts`); and every bot
is told what it is there for and to leave work it is not suited to with
its person. A deliverable that changes hands loses its bot.

**A bot handed work starts at once.** It is an ordinary run of the bot
on its owner's accounts, told the project, the charter in force, the
deliverable and what done looks like. A run that carries a project
(`projectOfRun`, `packages/agents/src/project-work.ts`) has the
project's tools (`lib/mcp-tools/projects`, `project_*`) whatever the bot
has ticked:

- reading: its projects, a project's plan and charter, a deliverable;
- everyday work, which does not wait for anyone: changing a deliverable
  (status, handing it in, what done looks like, dates and, for whoever
  may change the plan, whose it is), adding one, saving a milestone,
  drafting a charter;
- what only a person decides, which the bot can only recommend: signing
  a deliverable off or sending it back, approving or declining a
  charter. These always wait for the bot's owner to accept
  (`allowedActionsForRun` takes them out of what a bot may do unasked,
  whatever its settings say).

Each tool does what the screen's route does, through the same code
(`lib/projects/acting.ts`), as the bot's person: so a project
manager's bot can change the plan, and a contributor's bot can only
move its person's deliverables. A deliverable sent back with a note
starts its bot again on the note. Adding or removing people is not
something a bot does or recommends yet.

The same tools are a connector a bot can have ticked ("Renkei
projects") for its other runs, a scheduled status report or a
requirements pass among them; there every change waits for its owner
unless they allowed it.

**Every chat has them too, built in** (beside bots, cards, knowledge, memory and the sandbox: `ALWAYS_ON_CONNECTORS`,
`lib/chat/tool-config.ts`): on in every chat, chat space and code space,
and left out of the tool pickers (`listChatConnectors`), so there is
nothing to switch. A chat does what its person could do on the project's
pages, held to their role by the same steps (`lib/projects/acting.ts`,
which every route and tool ends in), a stakeholder included. Outside a
project's own chat they sit behind `find_tools`. Beside the plan's
tools there are tools for the project itself (`project_create`,
`project_change`, `project_sponsors_set`, `project_delete`), its people
and bots (`project_member_save`, `project_member_remove`,
`project_bot_bring`, `project_bot_remove`, `project_bots_lead`), work
handed to a bot (`project_deliverable_hand_to_bot`,
`project_deliverable_ask_bot`), removals (`project_milestone_remove`,
`project_deliverable_remove`, `project_charter_withdraw`), requests
(`project_request_send`, `project_request_answer`), updates
(`project_update_post`, `project_update_discard`), and files
(`project_file_read`, `project_file_add`, `project_file_remove`,
`project_file_details`, `project_folder_options`, `project_folder_set`,
`project_files_move`). People are named by email or subject, bots and
files by name or id.

`packages/agents/src/project-work.ts` sorts them for a bot: reading and
everyday work it does unasked on a project run; a person's decisions it
only proposes to its owner (signing off, the charter, answering a
request, sponsors, people, deleting the project); and what only a person
does is never given to a run and refused if a bot calls it
(`PROJECT_PERSON_TOOLS`: starting a project, bringing in, ruling and
asking their own bots, handing work to one, posting an update, where the
files are kept).

Not a tool yet: uploading a file's bytes (a file is put on the project
from the person's library or chat, `project_file_add`).

## Chat, asks, the FAQ, decisions and files

**Chat.** Anyone on a project talks with its assistant from the Chat
tab, in the chat's own composer. It is an ordinary chat that is about
the project (`chats.project_id`, migration 244): each turn the assistant
is told the project as the asker has it that day — goal, people, bots,
the plan, the charter in force, the asks, the FAQ, the decisions, the
files (`askBrief`, `lib/projects/asking.ts`; `lib/projects/ask.ts` hands
it to the turn). A chat is its asker's alone: nobody else on the project
reads it (`resolveChatAccess`), and it sits in their chat history like
any other.

- The chat of someone who **reads along** (a stakeholder or follower)
  has two tools of the chat's own (read one of the project's files,
  raise an ask) and the project tools, held to what they may do on the
  pages, and nothing else of theirs.
- **Everyone else** also has their own tools and the project's
  (`project_*`), which change what that person may change and ask first,
  as any change from a chat does.

The Projects page has the same composer, about all of the person's
projects: the chat it starts is an ordinary one, handed the list of
their projects with the first message (`lib/projects/home-brief.ts`).
The project tools are every chat's, so it reads and changes a project
from there.

**Asks.** Nobody hands out work by asking. A question the project does
not answer, or a request for something to be done or changed, is an ask
(`project_requests`, with a `kind` and a `title`). The assistant helps
the person make it specific — what exactly, why, by when — and raises
it once they say yes to its card. The whole team (project manager,
product owner, contributors) reads every ask; a stakeholder or follower
reads their own. The project manager or product owner answers it once:
takes it on as a deliverable under a milestone, answers it with a note
(kept in the FAQ when they say so), declines it with one, or puts it to
a decision. Whoever asked may withdraw it while it waits. What was
asked and answered is sealed under the project key. A bot does not
answer asks.

**FAQ.** `project_faqs`: a question and its answer, read by everyone on
the project, followers included, and the first place the assistant
answers from. Whoever answers asks keeps it.

**Decisions.** `project_decisions` is the log: something to be decided,
from an ask or written down by anyone on the team, and how it ended —
accepted, rejected, deferred (it still takes votes and is decided
later) or withdrawn. Everyone on the project reads it.

- The project has a rule a decision carries by (`projects.decision_rule`):
  a **majority** of the whole team, a **plurality** (more for than
  against), or **unanimous** (everyone voted, nobody against). A
  decision keeps the rule it was opened under.
- The team's votes — project manager, product owner, contributors —
  are counted against the rule. Stakeholders vote for, against or
  abstain beside them, as context that carries and blocks nothing; a
  project (`projects.stakeholders_vote`) or a single decision can leave
  them out. Followers do not vote.
- The project manager **or** the product owner records the outcome;
  either is enough. The rule is not a hard stop: accepting a decision
  its rule does not carry needs a note on why, which the log shows.
- A decision made of an ask answers it: accepted, it becomes the
  deliverable named or stands answered; rejected, it is declined.

The rules are `lib/projects/decisions.ts`'s; the routes refuse by them
and the Decisions tab offers by them.

**Files.** The Files tab holds the documents a project works from
(`project_files`). A file is an artifact in its adder's library, put on
the project with its key wrapped under the project's, so everyone on the
project opens it (`resolveArtifactAccess`) and the assistant reads it.
The team adds and removes them; taking one off leaves it in its owner's
library. A follower does not see them.

**Files in SharePoint.** A project is kept in Renkei, as above, until
its manager chooses a SharePoint folder for it on the Files tab: a site
found by name, one of its libraries, and a folder in it as deep as
wanted, or the library's top (`project_sharepoint_folders`;
`folder-picker.model.ts` says what each step asks). From then on a file
added to the project goes into that folder, under its own name and
beside any file of that name already there, and the project keeps a
pointer to it (`project_sharepoint_files`): the drive, the item, its
name and its address. Nothing of it is kept in Renkei.

Every SharePoint call goes out as the person acting — on their own
Microsoft sign-in when they have one, else on a SharePoint organization
account open to them (`connectionFor('sharepoint')`), and an account
kept to reading neither chooses a folder nor adds a file. So the picker
shows a manager only what SharePoint shows them, a file is written by
whoever added it, and the assistant reads a file as its asker. A file in
SharePoint is outside the project key: who opens it is SharePoint's to
decide, and someone on the project without access to the folder sees the
file's name and a link SharePoint will refuse.

Taking a file off the project leaves it in SharePoint. The manager can
choose another folder, or go back to keeping new files in Renkei; either
way the files already added stay where they are and on the project. A
bot adds no file to SharePoint and chooses no folder.

**Files from before the folder.** Choosing a folder also moves the
files the project already kept in Renkei (`moveFiles` in
`lib/projects/acting.ts`; `lib/projects/moving.ts` says what a file
shows meanwhile). Each goes as a background transfer of the manager's
own (`lib/transfers`, the worker's `filetransfers/move`), written to
SharePoint as them, resumable, and named in `project_files.move_transfer_id`
so the Files tab shows how far it has got. When Graph says a file is
whole and its size is the file's, the worker swaps the project's row for
a pointer to it in SharePoint, under who added it and when
(`handlers/project-file-arrived.ts`, `projects.fileMoved`), and deletes
the library file — unless something besides this project still uses it
(a chat it was sent in, a space, a share, another project), in which
case it stays in its owner's library and only leaves the project.

A move that paused (a sign-in lapsed) or did not finish (no room, an
empty file) leaves the file in Renkei with the reason beside it, and
the manager's "Move them now" picks up every file not on its way. A
file SharePoint already has under that name is put beside it, not over
it. Going back to Renkei for new files stops nothing already moving.

**What a file is about.** Once a file is in the project's folder the
organization's model reads it and says what it is: a title, a
description, tags, and a value for each of the library's columns the
file plainly answers (`lib/projects/describe-file.ts`; what is asked and
what of the answer is kept is `file-details.ts`). The text is the
file's own, or OCR's for a scan or a picture where the organization has
OCR, redacted as an upload's is. The title, description and tags are
kept on the project (`project_sharepoint_files`, migration 250) and
shown on the Files tab; the title goes to the library's Title column —
the file is never renamed — and the column values to their columns, in
one write to the file's fields as the person who added or looked at it.

Only columns whose values can be checked are offered to the model:
text, choice, number, yes/no and date, each value held to what the
column takes (a choice must be one the column offers, a date a real
day). People, lookups and managed metadata point at things in
SharePoint the model cannot name and are left to people, as are hidden
and read-only columns.

This is advisory and never holds up an upload, like a library file's
digest, and sits behind the same organization switch (summaries, admin →
Settings): while it is off no file's text goes to a model. A file is
described after the response that added it, or the next time someone who
keeps the project's files looks at them — which is how a file that
moved over from Renkei gets its details. Anyone who keeps the files can
correct the title, description and tags ("Details"); the title is
written through to SharePoint, and the columns are edited there. A file
still in Renkei shows its library summary and keywords instead.

Left for later: project memory and the assistant's own instructions, a
bot answering a stakeholder, and chats shared with the whole project.

## Order, and blocked work

Milestones stand in the order the plan gives them, and deliverables in
theirs under a milestone. Whoever changes the plan moves either a step
earlier or later (the arrows on the Plan tab; `position` in a change,
counted from 0), and moves a deliverable under another milestone from
its Edit, where it goes last. The store closes ranks behind a move
(`moveMilestone`, `moveDeliverable`).

The order is the plan's to keep, whatever the days say: a milestone due
before one that stands earlier is not refused. It carries one quiet line
saying which (`outOfOrder`, lib/projects/plan.ts) — open, dated
milestones only.

A deliverable's owner, or whoever changes the plan, can say it is
blocked, and must say what is in the way (`blockedReason`, sealed under
the project key). The project manager and product owner are told; the
milestone reads Blocked and the project needs attention while it lasts,
and the next update draft names it. Any other status clears the reason.

## Risks

A risk is something that could go wrong (`lib/projects/risks.ts`,
migration 259). Nobody picks low, medium or high: the form asks how bad
it would be if it happened (minor, serious, severe) and how likely it is
(unlikely, possible, likely), and the level is read off the two —
6 and up of the product is high, 3 or 4 medium, less is low
(`riskLevel`). Asking both makes people weigh a risk the same way, and
the two answers stay on its card as context.

A risk touches any number of the plan's milestones and deliverables, or
none: then it is about the whole project. It says what is being done
about it and who is watching it. Everyone on the project reads risks;
everyone but a stakeholder raises, changes and resolves them, and
resolving says how it ended. A resolved risk can be opened again;
whoever changes the plan deletes one raised by mistake. A high risk is
told to the project manager and product owner when it is raised. The
Overview lists the open ones, a deliverable's page the ones that touch
it, and the assistant is told them. `title`, `plan` and `resolution` are
sealed under the project key.

## How a project ends

The project manager closes a project as completed or cancelled
(`lib/projects/closing.ts`); cancelled says why. Everyone on it is told.
A closed project is read by everyone on it and changed by nobody: every
route but a read answers 409 (`projectRequest`), the chat tools refuse
the same, and the screens offer what a stakeholder is offered
(`asOffered`). The manager opens it again, or archives it: an archived
project leaves the Projects list for the Archived one (`?show=`), with
nothing deleted.

## Updates

An update is a short note on how the project stands, for everyone on it
(`lib/projects/updates.ts`). The project manager or product owner asks
for a draft on the Updates tab; it is written from the plan and the last
seven days' work — what was signed off, what is handed in or was sent
back, what is late or has nobody, the next milestone, a charter approved,
requests that came in (`updateFacts`). The organization's model puts the
facts into words (`update-draft.ts`); with no model, or one that does not
answer, the draft is the facts under plain headings. A project has one
draft at a time, only those who may post it see it, and it is edited
freely.

Nothing goes out until a person presses Post. Then everyone on the
project is notified, the Overview shows it as
the latest update, and the assistant is told it when someone asks about
the project. A bot of the project manager's or product owner's can
prepare the draft (`project_update_draft`, in its own words or from the
facts), on whatever schedule its owner runs it; its owner is told, and
posting stays theirs. The note is sealed under the project key.

A posted update that turns out wrong is worse than none, so the project
manager — only they, and never a bot — corrects it or deletes it
(`canCorrectUpdates`). A correction replaces the words, marks the update
as edited with the day, and tells everyone on the project unless the
manager unticks that; the earlier wording is not kept. A delete asks
first, and then the update is gone for everyone and for the assistant.

Left for later: a copy by email or WebEx, and a view across projects.

## What waits on someone

The Overview lists what is waiting on the person looking: a charter to
approve, work to sign off, something of theirs that came back with a
note, a project with no charter yet, requests to answer. The same moments write a
notification (and a push) to whoever it now waits on, and to whoever was
waiting for the answer: a charter sent, approved or sent back; a
deliverable handed in, signed off or sent back; an update posted; a request sent or
answered. These are always on in
the app; there is no per-person setting for them yet, and no email or
WebEx copy.

## Screens

`/projects` has the chat box about all of a person's projects, then the
projects they are on, each once, under what they are on it as: project
manager, contributor, product owner, sponsor, stakeholder, follower
(`lib/projects/listing.ts`). `?show=public` lists the public projects
they could follow. `/projects/new` starts one: a name, what it is for,
when, who, and a starter plan or a blank one. `/projects/[id]` has a tab
each for the Overview, the Plan, Risks, the Charter, the People, Chat,
Asks, Decisions, Updates and Files, and a page for each deliverable. The
Overview draws the plan as a timeline, milestones alone or with their
deliverables (`lib/projects/timeline.ts`): a deliverable runs from its
own start, or its milestone's, to its day. The screens say what things
are and leave how they work to tours. Behaviour is in the models beside
the components (`new-project.model.ts`, `project-screen.model.ts`,
`bot-work.model.ts`, `project-composer.model.ts`, `chat-tab.model.ts`,
`asks-tab.model.ts`, `decisions-tab.model.ts`, `updates-tab.model.ts`,
`files-tab.model.ts`, `tickets-card.model.ts`) and the rules in
`lib/projects/` (`roles.ts`, `charter.ts`, `sign-off.ts`, `bots.ts`,
`asking.ts`, `decisions.ts`, `updates.ts`); `e2e/projects.spec.ts` walks the paths end
to end: a stakeholder's read-only view, and a charter and a deliverable
taken to approved and signed off by two people, and a bot brought in,
handed a deliverable, doing it and handing it in, read by a teammate.

Projects is a row in the menu (a flag), above Spaces (a ringed planet).
Alt+P opens Projects; Spaces moved to Alt+S.

## Stages

1. **Spaces.** The old projects renamed, inside and out. _Done._
2. **Foundation.** Projects, the four roles, milestones and deliverables;
   the list, start, Overview, Plan and People screens. _Done._
3. **Charter and sign-off.** A charter the sponsor approves; a deliverable
   handed in for a look and signed off by the product owner; notifications
   for what waits on someone. The project key. _Done._
4. **Bots as contributors.** A person brings in their own bots and
   hands them work that was given to them, or lets them take the lead;
   a bot works as its person, and what a person decides waits for its
   owner. _Done._
5. **Stakeholders ask.** A project assistant that answers from the plan,
   in a chat that is the asker's alone; an ask the project manager or
   product owner takes on, answers, declines or puts to a decision; a
   project's own files. _Done._
6. **Updates.** A weekly update drafted from the plan and the week's work,
   on demand or by a bot, and posted by a person. _Done._
7. **Asks, decisions and followers.** Chat and Asks in place of Ask and
   Requests, the FAQ, the decision log with votes, public projects and
   followers, the Projects page by role with its chat box, and the plan
   as a timeline. _Done._

## Decided

- The project manager or the product owner drafts and posts an update.
- A draft is written when one of them asks, or by their bot; nothing is
  drafted or posted on a timer of the project's own.

- A chat with the project's assistant is its asker's alone. The team
  sees what is raised from it.
- The team reads every ask; a stakeholder or follower their own, until
  it is decided or its answer is in the FAQ.
- The project manager or the product owner answers an ask, and either
  of them records a decision. The team's votes are counted against the
  project's rule; stakeholders' are context. Accepting against the rule
  needs a note on why.
- A follower reads the Overview, the plan, updates, the FAQ and
  decisions, and asks; they do not vote. More than that is a
  stakeholder's.
- The team keeps the project's files.
- A project's files go to SharePoint once the project has a folder of
  its own there, chosen by its manager; there is no organization-wide
  root they fall under.
- SharePoint is written and read as the person acting, on their own
  Microsoft sign-in first and a SharePoint organization account second.
- A file in SharePoint is outside the project key; SharePoint's own
  permissions decide who opens it.
- A file moved to SharePoint is deleted from Renkei once SharePoint
  holds all of it.
- A file's details are written by the model without asking and can be
  corrected afterwards; the title goes in the Title column and the file
  keeps its name; people, lookup and managed-metadata columns are left
  to people.

- Work is assigned to a person, never to a bot: the person is
  accountable and delegates to their own bots.
- A bot hands work in by itself; sign-off and charter decisions it only
  recommends, and its owner accepts.

- Projects are encrypted under a project key like spaces, once they hold
  something to seal.
- Stakeholders are people in the organization, for now.
- A project has its own files and chats; it does not borrow a space's.
- The rename to spaces was a clean break: no redirects from the old
  addresses, no old tool names kept working.
