# Project management on Renkei — plan

Written 2026-09-23. Stage 1a (the Jira Admin connector's foundation) shipped
with this document, stage 1b (change requests and the first writes) right
after it, and then the first part of stage 1c (space templates and new
spaces); everything after that is the agreed direction, not code yet.

## What this is solving

Five decisions set the shape of this plan:

- **We are on Jira Premium**, so the Plans API (Advanced Roadmaps) is ours
  to use.
- **The heaviest pain is setting up spaces and keeping them in step with
  changing requirements.** Second is getting status out of people.
- **Every Jira admin change needs a person to confirm it.** No model, agent
  or external MCP client applies an admin change on its own.
- **Only Jira admins make changes.** A change request is its proposer's to
  apply, on their own grant; there is no queue for people without admin
  rights to route requests through.
- **Space templates live in a Renkei table.** Not a file in a repository
  and not a Confluence page — nothing new to depend on.

The stance underneath, as it was when this was written: Jira stays the
system of record for a team's tickets, plans and dates (`RENKEI.md`
Decision #1 — Renkei is not storage), and Jira already draws the timelines
(Plans), burndown and velocity. What makes Jira heavy is the work _around_
it: an afternoon of admin clicking to stand a space up, a steady queue of
"can you add an option to this field" as requirements move, and tickets
nobody updates — so the charts are wrong anyway. That legwork is what
this plan takes on.

That is still what the Jira Admin connector is for. It is no longer the
whole of project management here: Renkei now has Projects of its own — a
plan with milestones and deliverables, and people in roles working
through it, for work that has no Jira space and for the people around a
project who are not in Jira at all. Those are `docs/projects-design.md`.
Nothing below changes with them.

## Phase 1 — the Jira Admin connector

### Why its own connector

Jira administration cannot ride on the existing `atlassian` app:

1. **It needs classic scopes, and one Atlassian app cannot mix classic and
   granular.** The existing app is granular-only
   (`apps/web/lib/atlassian-scopes.ts`). The Plans API documents only the
   classic `read:jira-work`/`write:jira-work`; the Forms API creates
   templates under the classic `manage:jira-project`; and the configuration
   endpoints (fields, contexts, options, schemes, workflows, spaces) list
   classic `manage:jira-configuration`/`manage:jira-project` as their current
   scopes, with the granular equivalents still in Beta
   (`docs/jira-cloud-rest-api-open-api-spec.json`).
2. **The existing consent URL is already at Atlassian's length limit** — the
   reason JSM got its own app (`docs/atlassian-granular-scopes.md`).
3. **Least privilege, and a switch of its own.** Only Jira admins should ever
   grant it, and an org admin must be able to turn it off, or limit it to
   the Jira-admins group, without touching anyone's everyday Jira. JSM shares
   Jira's capability key today and so cannot be switched off separately;
   this connector gets its own.

`onbase-admin` is the precedent, line for line
(`docs/onbase-connector-design.md`, "Admin tools"): its own connector config
row, grant provider, connect flow, capability key, and card on the
Connectors page grouped under its vendor.

### Shape

| What                 | Value                                                 |
| -------------------- | ----------------------------------------------------- |
| Connector config key | `atlassian-admin` (a "Renkei Jira Admin" app)         |
| Grant provider       | `atlassian-admin`                                     |
| Capability key       | `jira-admin`                                          |
| Tools                | `jira_admin_*`                                        |
| Site                 | the grant's cloud id, as for the other Atlassian apps |

Scopes are classic, and each arrives with the stage whose tools call it — a
scope nothing calls only widens the consent screen
(`docs/atlassian-admin-scopes.md` holds the derivation):

| Scope                       | Unlocks                                                                                                                                           | Stage  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `read:jira-user`            | who the connected person is                                                                                                                       | 1a     |
| `read:jira-work`            | the access check, custom field search, a space's roles and permission/notification schemes, Plans and Forms reads                                 | 1a     |
| `manage:jira-configuration` | field contexts and options, work types, statuses and workflows, the issue type / screen / field configuration / workflow schemes, creating spaces | 1a     |
| `manage:jira-project`       | screens and tabs, space settings, form templates                                                                                                  | 1c, 1e |
| `write:jira-work`           | Plans writes: create and update plans, teams, capacity                                                                                            | 1d     |
| `offline_access`            | refresh tokens (request-time only)                                                                                                                | 1a     |

Adding a scope later means adding it to the app in the developer console,
to the catalog, and a reconnect for everyone already connected — the usual
cost, paid once per stage rather than asking for everything up front.

**Who connects it:** Jira admins. Jira enforces the real permission on every
call — _Administer Jira_ for site configuration, the schemes a space runs on
and Plans; _Administer Projects_ for a space's roles and its permission and
notification schemes — so Renkei does not reimplement it.
`jira_admin_check_access` says up front what the connected person can
administer, so someone without the rights gets a clear answer instead of a
string of 403s, and the org admin limits the connector's audience to the
Jira-admins IdP group.

### The confirm rule, enforced on the server

Every admin write is a **proposal**, stored as a **change request**: the
exact operations it will run, who proposed it (a person in chat, an
external MCP client, or one of their agents), and when it expires. Anything
on the MCP surface can create one. **Nothing on the MCP surface can apply
one.** Applying happens only from a signed-in person's browser session — a
review page listing every operation, and a session-authenticated route
behind its Apply button.

Why not the existing `*_preview` → `*_confirm` card pattern: in Renkei's own
chat it does guarantee a human click (the confirm route requires the chat
owner's session, `apps/web/lib/chat/widget-tools.ts`), but in an external
MCP Apps host the card and the model call the confirm tool with the same
token. The server cannot tell a click from a model call; keeping app-only
tools away from the model is the host's promise, not ours. For admin
changes that is not enough. Proposal tools return a link to the review page
where a confirm button would be.

Change requests also give:

- **Tamper-proof apply.** The apply route takes an id; the operations come
  from the stored row, never from the browser.
- **Freshness.** A request expires (24 hours by default), and apply re-reads
  the live configuration first, stopping on any precondition that no longer
  holds — the option already exists, the field was renamed.
- **An audit trail.** Who proposed, who applied, what each operation
  returned: a record of every admin change Renkei made.

Asking and approving are different people's jobs. A request belongs to
whoever filed it (their chat, their MCP client, their agent), who can follow
it and withdraw it; only an operator (`renkei-operator`) approves, and the
operations run on **the approving operator's own Jira grant**, not the
requester's. Everyone with an operator role sees every request on the review
list, with who asked, and is notified when one is waiting (not the person who
filed it). Someone known not to be an operator keeps the read tools and loses the
`jira_admin_propose_*` tools. Asking needs no admin connection: anyone with the
everyday **Jira connector** has `jira_request_admin_change`, a request in words
(`kind = 'request'`, recording the site it was made on); a person holding only
the admin connection gets `jira_admin_request_change` instead, so nobody sees two
tools for one thing. Approving requires the operator role _and_ a connected Jira
Administration grant on that site. An operator builds a request with the
matching propose tool (passing its id as `replaces`, which closes it as built)
or declines with a reason the requester reads. Tokens with no recorded roles,
an agent's among them, keep every tool — the approval, not the tool list, is
the control.

Approving does not apply inside the click. The route re-runs the gate,
checks the operator's connection to the site, moves the row to `queued`
(recording `approved_by`) and answers `202`; a job
(`lib/jira-admin/apply-job.ts`) runs in the web process's `after()`, touching
the row as it goes (`updated_at` is the heartbeat, `step` what it is doing).
A sweep on every web process starts queued rows left by a process that went
away. A job that dies partway is **never run again** — which operations reached
Jira is unknown — it is ended as failed, saying to check Jira. The requester and
the approver are both notified when it ends, including when it fails, and the
review page and list refresh themselves while anything runs, so the operator
can leave and come back.

### Stages

**1a — Foundation** (ships with this document). The app registration,
connect flow, capability gate and audience, and read tools:

- `jira_admin_check_access` — the connected person, whether they hold
  _Administer Jira_, and which spaces they administer.
- `jira_admin_list_fields` — custom fields with their type, and how many
  contexts and screens use each.
- `jira_admin_get_field` — one custom field's contexts: the spaces and work
  types each covers, and its options.
- `jira_admin_get_space_configuration` — a space's schemes (work types,
  workflows, screens, field configuration, permissions, notifications) and
  its roles with their members.
- `jira_admin_list_plans`, `jira_admin_get_plan` — Plans (an experimental
  Atlassian API; _Administer Jira_).

Turning 1a on:

1. In the Atlassian developer console, create an OAuth 2.0 (3LO) app
   ("Renkei Jira Admin"), add the Jira API's **classic** scopes
   `read:jira-user`, `read:jira-work` and `manage:jira-configuration`, and set
   its callback to `<origin>/api/oauth/callback` — the same callback as the
   other Atlassian apps.
2. In Renkei, Organization → Connector setup → Jira Administration: paste
   its client id and secret, and limit its audience to the Jira-admins IdP
   group.
3. Each Jira admin adds it from Connectors (it sits inside the Atlassian
   card) and connects; `jira_admin_check_access` confirms what they can
   administer.

**1b — Change requests and the first writes** (shipped; "1b as built"
below). The change-request store, the review page, the apply route, and
proposals for the most frequent maintenance chore: a field's options — add,
rename, disable, enable and reorder them. Creating a custom field and
adding a field to a screen tab moved to 1c: a new field is of no use until
it is on a screen, and screens take `manage:jira-project`, which 1c adds
anyway.

**1c — Spaces.** Create a space from a template or "like space X" (reusing
X's schemes); roles and their members; components and versions; a board
from a filter; a custom field with a space-scoped context, placed on a
screen tab. **Blueprints**: capture a space's configuration as a
declarative document, kept in a Renkei table, plan the difference against
the live site, and apply it as one change request.

The first part has shipped ("1c as built (first part)" below): templates in
a Renkei table, a new space from a template or like another space, its
roles, and a space compared against a template. It needed no new scope:
creating a space and adding role members are `manage:jira-configuration`,
which 1a already asks for. The second part brought `manage:jira-project`,
and so one reconnect ("1c as built (second part)"): components and versions
for new spaces, and a custom field placed on a space's screens. The third
part ("1c as built (third part)") added work types with their icons and
scheme mappings, changes to a screen's tabs and fields, and request types
for service projects — the last on the Jira Service Management grant, since
Atlassian documents that create under a granular scope only. The fourth
("1c as built (fourth part)") added automation rules, on the person's own
Atlassian API token, since the Automation API refuses OAuth apps. Still to
come: copying a scheme so one space can differ from its family — its own
screens above all, since a field on a shared screen shows in every space
that shares it — field configurations (required and hidden fields for
agents), workflows and statuses, and a board from a filter, which waits on
the Jira Software scopes for boards, not yet confirmed to work on a
classic-scope app.

**1d — Plans.** Create and update plans from spaces, boards and filters;
scheduling settings; plan-only teams with capacity and members;
cross-project releases.

**1e — Forms.** List, capture and stamp form templates between spaces;
publish a form to issue create or to a request type.

### 1b as built

- **The table.** `jira_admin_change_requests` (migration 120): the owner
  (tenant, subject), the agent when an agent run proposed it, the Jira site
  (cloud id) it was read from, the kind (`field_options` so far), a title,
  the proposer's reason, the exact operations as JSON, the status, and —
  once applied — what each operation returned, who applied it and when.
  Expiry is a timestamp read at apply time, not a sweep. Store:
  `apps/web/lib/jira-admin/change-requests.ts`.
- **Proposing.** `jira_admin_propose_option_changes` (an Act tool, so org
  read-only mode hides it) takes a field by id or exact name, a context by
  id or name — or a space key, meaning that space's own context, or the
  global one when it has none (and it says so) — and changes by option
  value: `add`, `rename`, `disable`, `enable`, `move` or
  `sortAlphabetically`, one level at a time (`parent` for a cascading
  select's children). It reads the live options, resolves names to ids, and
  refuses anything that could not apply ("Vendor already exists — disabled,
  enable it instead") before saving. It writes nothing to Jira. Its result
  links the review page; for an agent run, the act notification carries the
  same link. `replaces` supersedes one of the person's pending requests.
  `jira_admin_list_changes` lists them, and shows one with its results.
- **Reviewing.** `/[slug]/jira-admin/changes` lists a person's requests,
  waiting ones first; the Jira Administration card links there with a count.
  A request's page lists every operation in plain words and where it lands,
  with a global context called out, and — when applying is refused right
  now (read-only mode, the connector switched off, outside its audience,
  not connected, a grant without `manage:jira-configuration`) — says why in
  place of a working Apply button.
- **Applying.** `POST /api/tenant/{id}/jira-admin/changes/{id}/apply`,
  browser session only, owner only (anyone else's request is a 404). It
  re-asks the same org rules the MCP endpoint asks before registering the
  tool, refuses a request proposed for a different Jira site than the
  grant's, and claims the row with a conditional update so a double click
  applies once. Then it reads the field's options fresh and runs each
  operation in order — add, rename, enable, disable, move — re-checking it
  first against what is there now, and stops at the first that no longer
  holds or that Jira refuses. What ran stays (Jira has no transaction);
  the results say which operations were done, failed or not run, and the
  status reads applied, partly applied or failed. Every apply is an audit
  event, `jira_admin.change_applied`. `…/cancel` withdraws a pending one.
- **Nothing deletes.** Disabling keeps an option on the issues that carry
  it; there is no delete operation.

### 1c as built (first part)

- **Templates.** `jira_admin_space_templates` (migration 124): a name
  (unique per site, ignoring case), a description, the space it was saved
  from, and a document — the space's type, default assignee and category,
  its seven schemes by id and name (work types, screens, workflows, field
  configuration, permissions, notifications, issue security; field
  configuration and issue security may be "none"), and the groups in each
  role. Never the people: a template describes a kind of space, and who
  works in the next one is named when it is proposed. Org-wide, shared by
  the organization's Jira admins, and tied to the site it was saved from,
  since scheme ids mean nothing on another. Store:
  `apps/web/lib/jira-admin/space-templates.ts`.
- **Reading a space** (`apps/web/lib/jira-admin/space-config.ts`) takes the
  whole picture or nothing: a scheme that cannot be read fails the read,
  since a template without its permission scheme would quietly build spaces
  on the default one. Team-managed spaces are refused — they have no site
  schemes — and so, for now, are service desk spaces.
- **Tools.** `jira_admin_save_space_template` (with `overwrite` to replace
  one), `jira_admin_list_space_templates`, `jira_admin_delete_space_template`
  and `jira_admin_compare_space_to_template`, which reports each scheme,
  default, category and role group that differs — never corrects it.
  `jira_admin_propose_space` takes a key, name, lead and either `template`
  or `likeSpace`, plus people and groups per role, and checks everything it
  can before saving the proposal: the key and name are free, the lead and
  every member resolve (an exact email wins; several matches are refused), a
  template's schemes still exist. It writes nothing to Jira.
- **The change** (`create_space`, `apps/web/lib/jira-admin/space-creation.ts`)
  creates the space on the template's or source space's schemes — it runs ON
  them, not on copies, which keeps a family of spaces in step and which the
  review page says in so many words — then adds each role's groups and
  people. Every operation is labelled as an access change. Applying checks
  the key is still free, creates the space, and adds only the role members
  Jira did not already put in; it stops at the first step Jira refuses, and
  a space it created stays created.
- **Pages.** `/[slug]/jira-admin/templates` lists the organization's
  templates, read-only, linked from the Jira Administration card beside the
  proposed changes.

### 1c as built (second part)

- **A new scope, one reconnect.** `manage:jira-project` is the connect
  picker's "Space components, versions and screens" box — even reading a
  screen's tabs takes it. An org that saved its scopes before holds a
  ceiling without it until an admin ticks it under Connector setup; then
  each Jira admin reconnects (`docs/atlassian-admin-scopes.md`). A grant
  without it never sees `jira_admin_propose_space_field`, and a new space
  with components or versions says on its review page that it needs the
  reconnect, in place of an Apply button that would fail half-way:
  `changeScopes` asks for what each change's writes stand on, operation by
  operation.
- **Components and versions.** A template keeps the space's components —
  name, description and who their issues go to, never a lead, since a
  template holds no people (a component-lead rule falls back to the space's
  default). Templates saved before are read as "not kept", not as "none",
  and are not compared on components. `jira_admin_propose_space` brings the
  template's or source space's components, plus any more named in
  `components`, and creates the `versions` it is given; applying adds each
  one the new space does not have yet, by name.
- **A field for a space** (`space_field`, `lib/jira-admin/space-field.ts`;
  tool `jira_admin_propose_space_field`). A new field (`name`, `type`) or an
  existing one (`field`), for every work type in the space or the ones
  named. It reuses before it creates: a field of that name and type is
  used, one of that name and another type is refused, and so are several of
  the name. The space gets a context of its own only when it needs one — for
  options of its own, or because nothing covers it — and options already
  there are not asked for twice. Options on a context every space shares
  are refused and pointed at `jira_admin_propose_option_changes`, whose
  review page says "every space". Then the field goes on each screen the
  space shows those work types (`lib/jira-admin/space-screens.ts`), on the
  named tab or each screen's first.
- **Reach, named before anyone applies.** Since April 2026 Jira will not
  narrow or delete a field's context for every space (CHANGE-3019), and a
  new field comes with one — so a field shows wherever it is on a screen.
  The tool finds every other space that shows each screen, from the screen
  up (every screen scheme naming it, every work type screen scheme using
  those, their spaces), and refuses until the request says
  `sharedScreens: true`; the review page then names those spaces in the
  warning colour. "Could not tell" counts as shared, never as private.
- **Applying** creates the field only if no field of its name has appeared
  since, adds the context only if the space still has none of its own,
  adds only the options not there yet, and puts the field on each screen
  tab that is still there and does not already hold it — stopping at the
  first thing that has changed or that Jira refuses. A field it created
  stays created.

### 1c as built (third part): work types, screens and request types

- **A work type for a space** (`work_type`, `lib/jira-admin/work-type.ts`;
  tool `jira_admin_propose_work_type`). A new one by name, or a site-wide one
  of that name reused rather than made twice; an icon from Jira's system set
  (`jira_admin_list_work_type_icons` names them from their files — "bug",
  "story"); `subtask: true` for a subtask type. It is added to the space's
  work type scheme — a scheme other spaces share is named and refused until
  the request says `sharedScheme: true`, the review page naming those spaces
  in the warning colour, since the type appears in all of them. `like` a work
  type the space has gives the new one that type's screens (a mapping in the
  work type screen scheme) and workflow (the bulk workflow scheme update,
  carrying the scheme's version and every existing mapping); `workflow` names
  one; neither leaves the scheme's defaults, and the result says so. Changing
  an existing type's icon is called out as site-wide. Applying re-checks that
  no type of the name has appeared and that the space still runs on the
  schemes the proposal read. No new scope: everything is
  `manage:jira-configuration`.
- **Changes to a screen** (`screen_changes`, `lib/jira-admin/screen-changes.ts`;
  tools `jira_admin_get_space_screens`, which lists a space's screens with
  their tabs, fields and the other spaces showing each, and
  `jira_admin_propose_screen_changes`). Fields put on a tab, taken off it (the
  field and its values stay — not a delete), or moved (first, last, earlier,
  later); tabs added or renamed; the screen renamed. A screen shown by more
  than one space is named with them and refused until `sharedScreens: true`.
  Applying reads the tabs and fields again first and keeps them in step
  operation by operation. All `manage:jira-project`, which 1c already asked
  for. Still to come: copying a screen scheme so one space can differ.
- **A request type** (`request_type`, `lib/jira-admin/request-type.ts`; tool
  `jira_admin_propose_request_type`) — the one kind that runs on another
  grant. Atlassian documents the create under a granular JSM scope only, which
  the classic admin app cannot carry, so the tool reads the space here, reads
  the service desk and writes the request type on the person's Jira Service
  Management grant, and registers only for someone holding both with what
  each needs (the JSM picker's new, off-by-default **Set up request types**
  box). The confirm rule is unchanged: the apply route resolves the JSM grant
  by subject, checks it is on the proposal's site, and sends the create;
  the review page refuses, naming the box, until the grant carries it.
  What Jira's API cannot set is said up front: the headset icon, no portal
  group (hidden until an admin groups it in Project settings), the work
  type's fields — and no portal layout, required-by-customer flags, defaults
  or icons for request types, which the public API has no way to write.
  `docs/atlassian-admin-scopes.md`, "Request types".

### 1c as built (fourth part): automation rules, on an API token

Atlassian's Automation REST API refuses every OAuth app and takes an API
token (HTTP Basic) or a browser session only — so this is the one place
Renkei takes a credential typed in. The Jira Administration card gains an
**Atlassian API token** field beside the grant; the delegate stores it as a
grant of its own (`grant/store`), sends it as Basic to `api.atlassian.com`
and nowhere else, and the web app keeps a new token only after one call
through the delegate succeeds (`docs/atlassian-admin-scopes.md`,
"Automation rules"). On it:

- `jira_admin_list_automation_rules` and `jira_admin_get_automation_rule`
  read the site's rules — name, uuid, state, the spaces a rule is scoped to
  (ARIs resolved to keys on the admin grant), labels — and one rule's
  definition JSON (trigger and components), the shape a proposal takes.
- `jira_admin_propose_automation_rule_state` (`automation_state`) switches
  rules on or off; applying reads each rule again and leaves one already in
  that state alone.
- `jira_admin_propose_automation_rule` (`automation_rule`) creates a rule
  from a definition or a copy of an existing rule (Jira's ids stripped),
  scoped to named spaces or site-wide, or changes one — name, description,
  labels, scope, state or its whole definition, the rest kept. The stored
  payload is the whole rule as the API takes it; applying refuses an update
  once the rule's `updated` stamp has moved. Jira validates a definition
  when it is created.
- `jira_admin_propose_automation_run` (`automation_run`) runs a manual rule
  on named issues (keys resolved to ids on the admin grant), with the inputs
  it asks for; Jira answers per issue. Deleting a rule is not offered.

### Guardrails

- **No deletes in phase 1.** Deleting a custom field, an option or a scheme
  destroys data on every issue that used it.
- **Site-wide objects are treated as site-wide.** Custom fields and their
  contexts are global. Planning reuses before it creates ("a Story Points
  field already exists") and puts a space's new options in a context scoped
  to that space unless told otherwise.
- **Shared schemes are called out.** Editing a scheme changes every space
  that uses it; a proposal names those spaces, and a space-specific change
  defaults to copying the scheme first.
- **Access changes are labelled** on the review page (role members,
  permission schemes), since they change who can see what.
- **Experimental endpoints are named as such** (the Plans API, screen
  creation), so an Atlassian change there fails a proposal loudly.
- **Not possible, so not attempted:** board column and estimation settings
  (read-only in the API); a request type's portal form — its field
  layout, required-by-customer flags, portal defaults, hidden preset values,
  icon and portal group — which the Cloud API only reads (the Forms API,
  stage 1e, is the one documented way to shape what a customer fills in);
  the one-call "create a fully configured space" endpoint (Enterprise only —
  on Premium, a blueprint applies as individual calls).

### Keeping spaces in step with changing requirements

Most admin time is not the first setup; it is the trickle of changes after
it. Two pieces go after that:

1. **Propose in plain language, apply in one click.** "Add a Vendor option
   to the Source field in OPS" becomes a change request (1b), and so does
   "put a Vendor field on OPS's screens" (1c).
2. **Drift.** A space stood up from a template is compared to it; a
   difference is reported, never auto-corrected. On demand today
   (`jira_admin_compare_space_to_template`); on a schedule once agents can
   run it.

## Phase 2 — getting status out of people

Platform gaps come first:

- **Jira events that can start an agent.** Today only mail, WebEx, Zoom and
  batch events can (`packages/agents/src/trigger-catalog.ts`); Jira is only
  polled into the search index (`apps/worker/src/handlers/atlassian-watch.ts`,
  whose header explains why dynamic webhooks were ruled out). That poller
  should publish `jira/*` domain events — created, transitioned, assigned,
  field changed — working out what changed from the bulk changelog endpoint
  (`POST /rest/api/3/changelog/bulkfetch`: up to 1,000 issues a call, on
  scopes the existing app already holds, and unused today).
- **Asking someone other than the agent's owner.** `ask_person` asks only
  the owner. "What's the status of X?" has to reach the assignee, on WebEx
  or by email, with the answer written back to the issue.
- **Richer cards.** Markdown and links, and cards addressed to a team rather
  than only their owner.

Then the agents on top:

- **Status request.** Before a status meeting or report, ask each assignee
  of in-flight work a short structured question (where it stands, blocked?,
  new date) and write the answers back to the issues.
- **Hygiene nudges.** Stale in-progress work, missing estimates or due
  dates, unassigned sprint items — one message per person.
- **Meeting to work items** — buildable today: a finished Zoom transcript →
  `analyze_transcript` → an approval step → create and update issues.
- **Weekly status report.** A Confluence page or an email, rolled up from
  the answers and the issue history.

## Phase 3 — visibility

- A bulk issue-history tool, and small read-only burndown and velocity
  cards computed live from it.
- Timelines come from Plans (phase 1d). We do not build a Gantt.
- Capacity — calendar free/busy against assigned work — once the above
  lands.

## Not building

A Renkei task database, a Gantt editor, time tracking, boards, and deleting
automation rules (rule management runs on the person's own Atlassian API
token, since OAuth apps are refused — "1c as built (fourth part)").

## Decided

- **Blueprints live in a Renkei table** (1c): tenant-scoped rows, no
  repository or Confluence dependency. (Was: a table, a file in a
  repository, or a Confluence page.)
- **No propose-anyone queue.** Only Jira admins make changes, so a request
  is only ever its proposer's to apply. (Was: a queue routed to an IdP group
  or to whoever holds a `jira-admin` grant.)

## Fixed alongside

- `jira_create_version` and `jira_create_component` POSTed to
  `/project/{key}/version` and `/project/{key}/component`, which Jira only
  answers for GET. They now use `POST /version` (with the numeric
  `projectId`) and `POST /component` (with the project key), and the
  component lead resolves to an accountId.
- `sprint_summary` used `assignee != currentUser()`, which JQL never
  matches for an empty field, so unassigned sprint work dropped out of it.
