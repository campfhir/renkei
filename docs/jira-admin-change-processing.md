# How a Jira admin change request is processed today

A description of the change request feature as it stands, written so a
separate project (a Jira CLI that a code project's pipeline runs) can be
built from it without reading this repository. Code is quoted from
`apps/web` unless a path says otherwise; excerpts are trimmed, never
reworded.

The new project is assumed to use one client on one Atlassian API token
(section 6). Where sections 1 to 5 speak of grants and scopes, they
describe Renkei today; none of that carries over.

Contents

1. The shape of the feature
2. The stored row and its states
3. Proposing: how a request in names becomes operations by id
4. Approving: the route, the gate, the queue
5. The apply job
6. The HTTP client: one API token
7. The nine kinds: payload, re-checks, Jira calls
8. Every Jira endpoint the feature touches
9. What a CLI has to carry over, and what it can drop

---

## 1. The shape of the feature

Three steps, each in a different place:

| Step    | Where                                                                              | What it does                                                                                                                |
| ------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Propose | an MCP tool, `jira_admin_propose_*` (`lib/mcp-tools/jira-admin/`)                  | Reads Jira as it is, resolves names to ids, refuses what could not apply, stores `{kind, payload}`. Writes nothing to Jira. |
| Approve | `POST /api/jira-admin/changes/[changeId]/apply`, a browser session, operators only | Checks the gate, moves the row `pending → queued`, answers 202.                                                             |
| Apply   | `lib/jira-admin/apply-job.ts`, on the server                                       | Claims the row, resolves the approver's credentials, re-reads Jira, runs the operations in order, stores results.           |

The rule the whole thing is built around: no MCP tool writes to Jira. A
tool stores exact operations; a person approves from a signed-in page;
what runs is the stored row, never what a browser or a model sent at
apply time.

Each kind of change has one module in `lib/jira-admin/` with the same four
sections: the payload's types, `describe*` (plain words for the review
page and the results), `read*Payload` (parse the stored JSON or return
null), and `apply*`. The dispatcher is `applyChangeRequest` in
`lib/jira-admin/apply.ts`.

| Kind               | Module               | Credential it writes on today              |
| ------------------ | -------------------- | ------------------------------------------ |
| `field_options`    | `field-options.ts`   | Jira Administration OAuth grant            |
| `create_space`     | `space-creation.ts`  | Jira Administration OAuth grant            |
| `space_field`      | `space-field.ts`     | Jira Administration OAuth grant            |
| `work_type`        | `work-type.ts`       | Jira Administration OAuth grant            |
| `screen_changes`   | `screen-changes.ts`  | Jira Administration OAuth grant            |
| `request_type`     | `request-type.ts`    | Jira Service Management OAuth grant        |
| `automation_state` | `automation.ts`      | Atlassian API token (Basic)                |
| `automation_rule`  | `automation.ts`      | Atlassian API token (Basic)                |
| `automation_run`   | `automation.ts`      | Atlassian API token (Basic)                |
| `request`          | `change-requests.ts` | none: words for an operator, never applied |

---

## 2. The stored row and its states

Table `jira_admin_change_requests` (`packages/db` migrations 120 and 166):

```
id            uuid pk
tenant_id     uuid
subject       varchar(255)   -- who asked (or whose agent did)
agent_id      uuid null      -- the agent that proposed it, no FK
cloud_id      varchar(64)    -- the Jira site it was read from
site_url      varchar(255) null
kind          varchar(32)
title         varchar(300)
reason        text null      -- why, in the proposer's words; shown, never run
payload       jsonb          -- shaped by kind
status        'pending' | 'queued' | 'applying' | 'applied' | 'partial' | 'failed' | 'cancelled'
results       jsonb null     -- OperationResult[]
expires_at    timestamptz    -- created + 24h
created_at, updated_at       -- updated_at doubles as the job's heartbeat
applied_by, applied_at, cancelled_at
approved_by, approved_at     -- the operator whose connection the job acts on
step          text null      -- what the job is doing now
resolution    text null      -- why it was declined, or what it was built as
```

As the application reads it (`lib/jira-admin/change-requests.ts`):

```ts
export const CHANGE_REQUEST_TTL_HOURS = 24;
export const JOB_STALE_MS = 90 * 1000;

export type ChangeRequestStatus =
  | 'pending'
  | 'queued'
  | 'applying'
  | 'applied'
  | 'partial'
  | 'failed'
  | 'cancelled';

/** What a person is shown: the stored status, plus the two read from the clock. */
export type ChangeRequestState = ChangeRequestStatus | 'expired' | 'interrupted';

/** What one operation did when the request was applied. */
export interface OperationResult {
  /** The operation in plain words: "Add 2 options: Vendor, Partner". */
  label: string;
  outcome: 'done' | 'failed' | 'not_run';
  /** Why it failed, or a note on what was done. */
  detail?: string;
}

export function stateOf(change, now = new Date()): ChangeRequestState {
  if (change.status === 'pending' && change.expiresAt.getTime() <= now.getTime()) return 'expired';
  if (change.status === 'applying' && now.getTime() - change.updatedAt.getTime() > JOB_STALE_MS) {
    return 'interrupted';
  }
  return change.status;
}
```

Two states are read from the clock, not stored: a pending row past
`expires_at` is `expired` (nothing sweeps it; the transitions below refuse
it), and an `applying` row untouched for 90 seconds is `interrupted`.

Every transition is one conditional `UPDATE`, so of two callers exactly one
wins (`packages/db/src/store/domains/jira-changes/postgres.ts`):

```ts
async queue(id, { approvedBy, step, exceptKind }) {      // approve
  ...set({ status: 'queued', approved_by: approvedBy, approved_at: NOW(), updated_at: NOW(), step })
    .where('id', '=', id)
    .where('kind', '<>', exceptKind)                     // a 'request' in words cannot be approved
    .where('status', '=', 'pending')
    .where('expires_at', '>', sql`NOW()`)
},
async startQueued(id, step) {                            // the job takes it
  ...set({ status: 'applying', updated_at: NOW(), step })
    .where('id', '=', id).where('status', '=', 'queued')
},
async setStep(id, step) {                                // heartbeat
  ...set({ step, updated_at: NOW() })
    .where('id', '=', id).where('status', 'in', ['queued', 'applying'])
},
async reclaimStale(id, staleMs) {                        // a dead job's row
  ...set({ updated_at: NOW() })
    .where('id', '=', id).where('status', '=', 'applying')
    .where('updated_at', '<', sql`NOW() - (${staleMs} * INTERVAL '1 millisecond')`)
},
async finish(id, outcome) {
  ...set({ status: outcome.status, results: json(outcome.results), applied_by, applied_at: NOW(),
           updated_at: NOW(), step: null })
    .where('id', '=', id).where('status', '=', 'applying')
},
async cancel(id, { subject, resolution }) {              // withdraw (own) or decline (operator)
  ...set({ status: 'cancelled', cancelled_at: NOW(), updated_at: NOW(), resolution? })
    .where('id', '=', id).where('status', '=', 'pending') [.where('subject', '=', subject)]
},
async listRunnable(staleMs, limit) {                     // what the sweep looks at
  ... where status = 'queued' OR (status = 'applying' AND updated_at < NOW() - staleMs)
      order by updated_at asc, id limit
},
```

```
pending ──approve──▶ queued ──job claims──▶ applying ──▶ applied | partial | failed
   │                                            │
   ├─ cancel / decline ─▶ cancelled             └─ no heartbeat for 90s ─▶ failed ("check Jira")
   └─ 24h pass ─▶ (reads as) expired
```

Who sees what: the requester sees their own rows, an operator sees
everyone's, anyone else gets "not found" rather than "forbidden" (`mayView`).

Creating a row also notifies operators
(`notifyOperatorsOfRequest`, `lib/admin-changes/notify.ts`); finishing one
notifies the requester and the approver (`notifyChangeOutcome`) and writes
an audit event `jira_admin.change_applied`.

---

## 3. Proposing: how a request in names becomes operations by id

A propose tool takes what a person would say ("add Vendor to Source in
OPS") and stores what Jira takes (field `customfield_10321`, context
`10400`, `POST …/option`). This is the half a CLI needs most, because
Jira's ids differ from site to site and nothing in a repository should
carry them.

Each tool follows the same order:

1. Resolve the caller's access (the grant and its `cloudId`).
2. Look up every name against the live site and refuse an ambiguous or
   unknown one, listing the candidates. Never guess between two.
3. Refuse what cannot apply: a locked field, a team-managed space, a
   duplicate name, an option already disabled.
4. Work out reach: which other spaces share the context, screen or scheme.
   Refuse to go ahead on something shared unless the caller passed an
   explicit flag (`sharedScreens: true`, `sharedScheme: true`).
5. Build the operations, with ids filled in, in a fixed order.
6. Store the row and answer with the plain-words lines and the review link.

### Field options, in full

Inputs: `field`, `context?`, `space?`, `parent?`, `add[]`, `rename[{from,to}]`,
`disable[]`, `enable[]`, `move{options[], position}`, `sortAlphabetically`,
`reason`, `replaces`.

Picking the context (`lib/mcp-tools/jira-admin/changes.ts`, `pickContext`):

- `context` given: by id, else by exact name; several of that name is a refusal.
- `space` given: the space's own context from
  `GET /field/{id}/context/projectmapping`, else the global context, with a
  note that every space without its own context will see the change.
- neither: only if the field has exactly one context.

Then `planOptionOperations` (`lib/jira-admin/field-options.ts`) turns
values into operations. The order is fixed (add, rename, enable, disable,
move) so a move can place options the same request adds or renames:

```ts
export function planOptionOperations(
  input: OptionChangeInput,
  level: readonly LiveOption[]
): { ok: true; operations: OptionOperation[] } | { ok: false; reason: string } {
  const add = cleanValues(input.add);
  ...
  if (moveValues.length > 0 && input.sortAlphabetically) {
    return { ok: false, reason: 'Pass move or sortAlphabetically, not both.' };
  }
  ...
  const duplicate = add.find((value, index) => add.findIndex((v) => same(v, value)) !== index);
  if (duplicate) return { ok: false, reason: `“${duplicate}” is in add twice.` };

  // One change per option: renaming and then disabling the same one in a
  // single request reads ambiguously on the review page, and gains nothing.
  const touched = new Map<string, string>();
  const find = (value: string) => level.find((option) => same(option.value, value));
  const claim = (value: string, as: string): Check => {
    const option = find(value);
    if (!option) {
      const close = level
        .filter((candidate) => candidate.value.toLowerCase().includes(value.toLowerCase()))
        .slice(0, 5)
        .map((candidate) => candidate.value);
      return {
        ok: false,
        reason:
          `There is no option “${value}” here.` +
          (close.length > 0 ? ` Did you mean ${quoted(close)}?` : ''),
      };
    }
    ...
  };

  const operations: OptionOperation[] = [];
  if (add.length > 0) operations.push({ op: 'add', values: add });
  ... // rename, enable, disable: each claims its options and records optionId + current value

  // Dry-run what comes before the move, so it can name options this same
  // request adds or renames.
  let after: LiveOption[] = [...level];
  for (const operation of operations) {
    const check = checkOperation(operation, after);
    if (!check.ok) return check;
    after = simulate(operation, after);
  }
  ... // move by value against `after`; sortAlphabetically becomes one move of every option
  return { ok: true, operations };
}
```

`checkOperation` is the rulebook shared by planning and applying, which is
why an approved proposal fails at apply only when Jira moved underneath it:

```ts
export function checkOperation(operation: OptionOperation, level: readonly LiveOption[]): Check {
  const byId = (id: string) => level.find((option) => option.id === id);
  switch (operation.op) {
    case 'add': {
      for (const value of operation.values) {
        const existing = level.find((option) => same(option.value, value));
        if (existing) {
          return {
            ok: false,
            reason: existing.disabled
              ? `“${existing.value}” already exists, disabled — enable it instead of adding it again.`
              : `“${existing.value}” already exists.`,
          };
        }
      }
      return { ok: true };
    }
    case 'rename': {
      for (const rename of operation.renames) {
        const option = byId(rename.optionId);
        if (!option) return { ok: false, reason: `The option “${rename.from}” no longer exists.` };
        if (option.value !== rename.from) {
          return {
            ok: false,
            reason: `“${rename.from}” has been renamed to “${option.value}” since this was proposed.`,
          };
        }
        const clash = level.find(
          (other) => other.id !== rename.optionId && same(other.value, rename.to)
        );
        if (clash) return { ok: false, reason: `An option named “${clash.value}” already exists.` };
      }
      return { ok: true };
    }
    case 'enable':
    case 'disable': ... // the option exists and still has the value it was proposed under
    case 'move': ...    // every option named exists, by id or by value
  }
}
```

### The other tools, in brief

| Tool                                       | Inputs                                                                                          | What planning resolves and refuses                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `jira_admin_propose_space_field`           | `space`, `field` or `name`+`type`, `options[]`, `workTypes[]`, `tab`, `sharedScreens`           | Refuses a team-managed space. An existing field of the same name and type is used instead of creating a second; a different type is refused. Decides between `add_options` (the space has its own context), nothing (a global context covers it and no options were asked), or `add_context`. Finds the space's screens through its schemes (`readSpaceScreens`), drops screens the field is on already, and finds the other spaces showing each screen (`otherSpacesOnScreens`). |
| `jira_admin_propose_work_type`             | `space`, `name`, `description`, `subtask`, `icon`, `like`, `workflow`, `sharedScheme`           | Looks for a site-wide work type of that name; reads the space's work type, screens and workflow schemes; names the other spaces on the work type scheme; `like` copies another work type's screen scheme and workflow.                                                                                                                                                                                                                                                            |
| `jira_admin_propose_screen_changes`        | `screen`, `add`, `remove`, `move`, `addTabs`, `renameTabs`, `rename`, `sharedScreens`           | Screen by id or exact name; fields by name against `…/availableFields` and the tabs' own fields; names the spaces that show the screen.                                                                                                                                                                                                                                                                                                                                           |
| `jira_admin_propose_space`                 | `key`, `name`, `lead`, `template` or `likeSpace`, `members`, `components`, `versions`           | Validates the key (`/projectvalidate/key`) and the name; resolves the lead and members (`/user`, `/user/search`, `/group/bulk`) and roles (`/role`); reads the base's seven schemes, roles and components from a saved template or a live space.                                                                                                                                                                                                                                  |
| `jira_admin_propose_request_type`          | `space`, `name`, `workType`, `description`, `helpText`                                          | The space on the admin grant, the service desk (`/servicedeskapi/servicedesk/{key}`) on the JSM grant; the work type by name among the space's.                                                                                                                                                                                                                                                                                                                                   |
| `jira_admin_propose_automation_rule_state` | `rules[]`, `enabled`                                                                            | Rules by uuid or exact name from the summaries; records each one's current state as `from`.                                                                                                                                                                                                                                                                                                                                                                                       |
| `jira_admin_propose_automation_rule`       | `update` or `name` + (`definition` or `copyFrom`), `description`, `labels`, `spaces`, `enabled` | A new rule's JSON is the given definition or a copy with Jira's ids stripped (`definitionForCopy`), with name, state, scope ARIs, actor and author filled in. An update starts from the live rule, changes only what was given, and records the rule's `updated` stamp.                                                                                                                                                                                                           |
| `jira_admin_propose_automation_run`        | `rule`, `issues[]`, `inputs`                                                                    | Each issue key to its id (`GET /issue/{key}?fields=id`).                                                                                                                                                                                                                                                                                                                                                                                                                          |

How a space's screens are found is worth knowing before designing a file
format, because it is three hops (`lib/jira-admin/space-screens.ts`):

```
space ──▶ work type screen scheme        GET /issuetypescreenscheme/project?projectId=…
      ──▶ screen scheme per work type    GET /issuetypescreenscheme/mapping?issueTypeScreenSchemeId=…
                                         (an "issueTypeId: default" row is the fallback)
      ──▶ create / edit / view screen    GET /screenscheme?id=…   (screens.default is the fallback)
      ──▶ tabs                           GET /screens/{id}/tabs
```

and sharing is found from the screen up: every screen scheme naming the
screen (`GET /screenscheme?expand=issueTypeScreenSchemes`), then the spaces
on each work type screen scheme using those
(`GET /issuetypescreenscheme/{id}/project`). When Jira will not answer, the
screen is treated as possibly shared, never as private.

---

## 4. Approving: the route, the gate, the queue

`app/api/jira-admin/changes/[changeId]/apply/route.ts`, in order:

```ts
const session = await getSessionFromRequest(request);
if (!session) return 401;
if (!session.roles.includes(ROLE_OPERATOR)) return 403;   // 'Only an operator can approve a change to Jira.'

const change = await getChangeRequestById(changeId);
if (!change) return 404;
if (change.kind === REQUEST_KIND) return 409;             // words, not a proposal
const state = stateOf(change);
if (state !== 'pending') return 409;                      // NOT_PENDING[state] says which

const gate = await applyGate(session.subject, session.roles, change);
if (!gate.ok) return 403;                                 // gate.reason

// Refuse now, with the reason, what the job would only fail later on: the
// operator has no usable connection to the site this was proposed for.
const resolved = await resolveApplyAccess(session.subject, change);
if (typeof resolved === 'string') return 409;

if (!(await queueChangeRequest(change.id, session.subject))) return 409;
after(() => runApplyJob(change.id));
return 202 { status: 'queued' };
```

The request body is ignored. The operations come from the stored row.

`applyGate` (`lib/jira-admin/apply.ts`) asks, in this order, and answers
with a sentence a person can act on:

1. The organization is not in read-only mode.
2. Jira Administration is not switched off for the organization.
3. If the connector is limited to certain people, the approver is one.
4. The approver has a connected Jira Administration grant.
5. That grant holds the scopes this kind needs (`changeScopes`, below).
6. For `request_type`: a JSM grant exists and holds the three granular
   request type scopes.
7. For the automation kinds: an Atlassian API token is saved.
8. The org-wide tool projection allows `jira_admin_apply_change` (the rule
   itself; 1–7 exist to give the reason).

```ts
export function changeScopes(change: Pick<ChangeRequest, 'kind' | 'payload'>): string[] {
  if (change.kind === FIELD_OPTIONS_KIND) return ['manage:jira-configuration'];
  if (change.kind === CREATE_SPACE_KIND) {
    const payload = readCreateSpacePayload(change.payload);
    if (payload) return createSpaceScopes(payload); // + manage:jira-project with components or versions
  }
  if (change.kind === WORK_TYPE_KIND) return ['read:jira-work', 'manage:jira-configuration'];
  if (change.kind === SCREEN_CHANGES_KIND) return ['manage:jira-project'];
  if (change.kind === REQUEST_TYPE_KIND) return ['read:jira-work'];
  if (isAutomationKind(change.kind)) return ['read:jira-work'];
  return ['read:jira-work', 'manage:jira-configuration', 'manage:jira-project'];
}
```

`resolveApplyAccess` (`lib/jira-admin/apply-job.ts`) resolves the
approver's credentials and checks each is on the site the proposal was
read from:

```ts
const access = await resolveJiraAdminAccess({ subject });
if (typeof access === 'string') return access;
if (access.cloudId !== change.cloudId) {
  return (
    'Your Jira Administration connection is on a different Jira site than the one this ' +
    'change was proposed for, so it was not applied.'
  );
}
// request_type: the JSM grant, same cloudId check
// automation kinds: the API token grant, same cloudId check
return { access, jsm, automation };
```

The operations run on the approver's connection, not the requester's.

---

## 5. The apply job

`runApplyJob(changeId)` is safe to call from anywhere any number of times;
only the call that wins the row does anything.

```ts
export async function runApplyJob(changeId: string): Promise<void> {
  let change = await getChangeRequestById(changeId);
  if (!change) return;

  if (change.status === 'applying') {
    if (!(await reclaimStaleChange(change.id))) return;
    await end(change, 'failed', failure(
      'Apply the change request',
      'The server stopped partway through this change. Some of it may have reached Jira; check Jira before asking for it again.'
    ));
    return;
  }
  if (change.status !== 'queued' || !(await startQueuedChange(change.id))) return;
  change = (await getChangeRequestById(changeId)) ?? change;

  const approver = change.approvedBy;
  if (!approver) { await end(change, 'failed', failure('Start the change', 'No operator is recorded as having approved this change.')); return; }

  let heartbeat: ReturnType<typeof setInterval> | undefined;
  try {
    const gate = await applyGate(approver, [ROLE_OPERATOR], change);       // asked again: settings may have changed
    if (!gate.ok) { await end(change, 'failed', failure('Check this can still be applied', gate.reason)); return; }
    const resolved = await resolveApplyAccess(approver, change);
    if (typeof resolved === 'string') { await end(change, 'failed', failure('Connect to Jira', resolved)); return; }

    await setStep(change.id, 'Applying the change in Jira');
    heartbeat = setInterval(() => void setStep(change.id, 'Applying the change in Jira'), HEARTBEAT_MS);  // 5s
    const outcome = await applyChangeRequest({ subject: approver }, resolved.access, change, {
      jsm: resolved.jsm,
      automation: resolved.automation,
    });
    clearInterval(heartbeat);
    heartbeat = undefined;
    await end(change, outcome.status, outcome.results);
  } catch (error) {
    if (heartbeat) clearInterval(heartbeat);
    logger.error(...);
    await end(change, 'failed', failure('Apply the change request',
      'Something went wrong partway; check Jira for what reached it.'));
  }
}
```

Three things about it:

- **The row is the queue.** `after()` starts the job from the approving
  request; a sweep on every web process (`startApplyJobRecovery`, every 10
  seconds, from `instrumentation.ts`) starts a queued row whose process
  went away first.
- **A job that dies mid-apply is never run again.** Which operations
  reached Jira is unknown, and repeating half of them is judged worse than
  stopping. The sweep ends the row as failed, telling the person to check
  Jira.
- **`end`** stores the results, logs a warning unless everything applied,
  writes the audit event (kind, status, operations, done, site, requester,
  the proposing agent) and notifies the requester and approver.

The dispatcher parses the payload with the kind's reader and calls its
`apply*`; a payload that does not parse runs nothing:

```ts
export async function applyChangeRequest(scope, access, change, grants = {}) {
  if (change.kind === FIELD_OPTIONS_KIND) {
    const payload = readFieldOptionsPayload(change.payload);
    if (payload) return applyFieldOptions(scope, access, payload);
  }
  ... // create_space, space_field, work_type, screen_changes on `access`
  ... // request_type on grants.jsm; the automation kinds on grants.automation
  return {
    status: 'failed',
    results: [{
      label: 'Read the change request',
      outcome: 'failed',
      detail: 'This change request is not in a shape Renkei can apply; nothing was changed.',
    }],
  };
}
```

Every `apply*` returns the same thing and follows the same loop:

```ts
Promise<{ status: 'applied' | 'partial' | 'failed'; results: OperationResult[] }>;

for (const operation of payload.operations) {
  const label = describe(operation);
  if (stopped) {
    results.push({ label, outcome: 'not_run' });
    continue;
  }
  const step = await doIt(operation); // re-reads Jira first
  if (!step.ok) {
    results.push({ label, outcome: 'failed', detail: step.error });
    stopped = true;
    continue;
  }
  results.push({ label, outcome: 'done', ...(step.note ? { detail: step.note } : {}) });
}
const done = results.filter((result) => result.outcome === 'done').length;
return { status: done === results.length ? 'applied' : done === 0 ? 'failed' : 'partial', results };
```

In order, stop at the first failure, everything after it is `not_run`.
What ran before the failure stays: Jira has no transaction to roll back.
An operation that finds its work already done reports `done` with a note
("It was in the scheme already."), which is what makes most of the kinds
safe to run twice. `automation_state` is the one exception to stopping: it
carries on to the next rule after a failure.

---

## 6. The HTTP client: one API token

### In the new project

One client, one credential: an Atlassian API token for a dedicated
account, sent as HTTP Basic on every call. No OAuth app, so no scopes of
either kind; what the account may do in Jira is the only limit.

```ts
interface JiraAccess {
  siteUrl: string; // https://x.atlassian.net
  cloudId: string; // the Automation base and ARIs are keyed by it
  email: string; // the Basic user name
  token: string; // from the environment, never from a file
  accountId: string; // from /myself; a new automation rule's actor and author
}
```

| Paths                                     | Base                                                         |
| ----------------------------------------- | ------------------------------------------------------------ |
| `/rest/api/3/…`, `/rest/servicedeskapi/…` | `{siteUrl}`                                                  |
| `/rest/v1/rule…` (automation)             | `https://api.atlassian.com/automation/public/jira/{cloudId}` |

Every call: `Authorization: Basic base64(email:token)`,
`Accept: application/json`, and `Content-Type: application/json` only with
a body. Creating a request type also sends `X-ExperimentalApi: opt-in`.

Configuration, from the pipeline environment's variables: the site URL,
the email, and the token as a secret. The cloud id can be given or looked
up once from the site (`GET {siteUrl}/_edge/tenant_info` answers
`{ cloudId }`).

A preflight replaces the scope gate (`jira whoami`):

- `GET /rest/api/3/myself` proves the token and gives `accountId`.
- `GET /rest/api/3/mypermissions?permissions=ADMINISTER,ADMINISTER_PROJECTS`
  says whether the account holds Administer Jira, which Jira checks on
  site configuration, and Administer Projects.

Without scopes the two refusals read plainly: a 401 is the token or the
email, a 403 is the account's permissions in Jira.

Because nothing narrows the token, the account is the control. Keep the
admin account's token on the protected deploy environment only, and give
pull request checks the token of an account without admin rights, so a
plan cannot write.

Not verified in this repository: that Basic auth with an API token is
accepted on `/rest/api/3` and `/rest/servicedeskapi` at the site URL
(Renkei uses OAuth for those), and the `tenant_info` lookup. The
Automation API on an API token is what Renkei does today. Check the first
two against the site before building on them.

### In Renkei today, for reference

`lib/mcp-tools/jira-admin/client.ts`. Everything goes through one function;
the access object says where and as whom.

```ts
export interface JiraAdminAccess {
  cloudId: string;
  siteUrl: string; // https://x.atlassian.net, for links; may be empty
  accountId: string;
  auth: AuthedFetch; // attaches the credential; the app never sees the token
  label?: string; // for a refusal's wording
  baseUrl?: string; // in place of the Jira gateway (the Automation API)
  apiToken?: boolean; // a 401 means the token, not a scope
}

export type JiraAdminResult =
  | { ok: true; body: unknown }
  | { ok: false; error: string; status?: number }; // status absent when Jira was unreachable
```

Renkei holds three credentials per person, which the new client replaces
with the one above:

| Credential                                                 | Base URL                                                     | Auth                | Used for                               |
| ---------------------------------------------------------- | ------------------------------------------------------------ | ------------------- | -------------------------------------- |
| Jira Administration grant (OAuth 3LO, classic scopes)      | `https://api.atlassian.com/ex/jira/{cloudId}`                | Bearer              | `/rest/api/3/…` configuration          |
| Jira Service Management grant (OAuth 3LO, granular scopes) | same gateway                                                 | Bearer              | `/rest/servicedeskapi/…` request types |
| Atlassian API token                                        | `https://api.atlassian.com/automation/public/jira/{cloudId}` | Basic `email:token` | `/rest/v1/rule…`                       |

Why three: a classic-scope app cannot carry the granular scope creating a
request type needs, and Atlassian's Automation API states "Forge and OAuth2
apps cannot access this REST resource". Both reasons are about OAuth apps
and neither applies to an API token.

The request function's behaviour is worth keeping as it is.

What the request function does (`jiraAdminRequest`):

- Sends `Accept: application/json`, and `Content-Type: application/json`
  only with a body.
- A timeout on every call. A timed-out write reports
  "the change may still have gone through; check Jira before retrying".
- Parses the body as JSON if it can; a non-2xx becomes a sentence built
  from the status and Jira's own reasons:

```ts
function jiraReasons(body: unknown): string[] {
  const record = rec(body);
  const messages = Array.isArray(record.errorMessages) ? ... : [];
  const fieldErrors = Object.values(rec(record.errors)).filter(...);
  // The servicedeskapi says it in the singular.
  const single = typeof record.errorMessage === 'string' && record.errorMessage ? [record.errorMessage] : [];
  return [...messages, ...fieldErrors, ...single].slice(0, 2);
}

function describeStatus(status, reasons, label, apiToken): string {
  const why = reasons.length > 0 ? ` ${reasons.join(' ')}` : '';
  if (status === 401 && apiToken) return `Atlassian refused the ${label} (401): it may have been revoked or belong to another email. ...${why}`;
  if (status === 401) return `Jira refused the ${label} token (401). The app registration may be missing a scope this call needs; ...${why}`;
  if (status === 403) return 'Jira refused (403): this needs Administer Jira, or Administer Projects for the space. ...' + why;
  if (status === 404) return `Not found (404), or not visible to the connected account.${why}`;
  if (status === 429) return 'Jira is rate limiting (429); try again shortly.';
  return `Jira answered ${status}.${why}`;
}
```

- No retry and no backoff on 429. The call fails and the operation with it.

Paging (`jiraAdminPages`): `startAt` + `maxResults=100`, page after page
until `isLast !== false` or an empty page, capped (10 pages by default)
with `truncated: true` past the cap, so a caller says "and more" instead
of treating a partial list as whole. The Automation API pages by a
`cursor` read from `links.next`.

Two helpers the modules lean on: `rec(value)` (an object, or `{}`) and
`records(value)` (the objects of a bare array, or of a paged body's
`values`).

---

## 7. The nine kinds: payload, re-checks, Jira calls

Paths are under `/rest/api/3` unless they start with `/rest/`.

### 7.1 `field_options`

```ts
export type OptionOperation =
  | { op: 'add'; values: string[] }
  | { op: 'rename'; renames: { optionId: string; from: string; to: string }[] }
  | { op: 'enable'; options: { optionId: string; value: string }[] }
  | { op: 'disable'; options: { optionId: string; value: string }[] }
  | { op: 'move'; options: OptionRef[]; position: 'First' | 'Last' }; // OptionRef: { id?: string; value: string }

export interface FieldOptionsPayload {
  field: { id: string; name: string; type: string };
  context: { id: string; name: string; global: boolean; spaces: string[] };
  /** Set when the changes apply to one cascading parent's children. */
  parent: { id: string; value: string } | null;
  operations: OptionOperation[];
}
```

Apply: read every option of the context
(`GET /field/{fieldId}/context/{contextId}/option`, up to 20 pages; more is
refused), check a cascading parent still exists under the same value, then
per operation run `checkOperation` against the level as it now stands and
send:

| op               | Call                                 | Body                                                            |
| ---------------- | ------------------------------------ | --------------------------------------------------------------- |
| add              | `POST /field/{f}/context/{c}/option` | `{ options: [{ value, optionId?: parentId }] }`                 |
| rename           | `PUT …/option`                       | `{ options: [{ id, value }] }`                                  |
| enable / disable | `PUT …/option`                       | `{ options: [{ id, disabled }] }`, only those not already there |
| move             | `PUT …/option/move`                  | `{ customFieldOptionIds: [...], position: 'First' \| 'Last' }`  |

The level kept in memory is updated after each send (an add's new ids come
from the response), so a later move can name an option this request added.
Nothing is deleted; a disabled option stays on the issues that carry it.

### 7.2 `space_field`

```ts
export type SpaceFieldOperation =
  | { op: 'create_field'; name: string; description: string | null; type: FieldTypeName }
  | {
      op: 'add_context';
      name: string;
      issueTypes: { id: string; name: string }[];
      options: string[];
    }
  | { op: 'add_options'; contextId: string; contextName: string; options: string[] }
  | {
      op: 'add_to_screen';
      screenId: string;
      screenName: string;
      tabId: string;
      tabName: string;
      tabNote: string | null;
      uses: ScreenUse[];
      sharedWith: string[];
      moreShared: boolean;
    };

export interface SpaceFieldPayload {
  space: { id: string; key: string };
  /** `id` is null when the first operation creates the field. */
  field: { id: string | null; name: string; typeLabel: string };
  operations: SpaceFieldOperation[];
}
```

Field types a proposal can create, with the Jira key and searcher each maps
to (prefix `com.atlassian.jira.plugin.system.customfieldtypes:`):

| Name        | Key             | Searcher                | Options |
| ----------- | --------------- | ----------------------- | ------- |
| select      | select          | multiselectsearcher     | yes     |
| multiselect | multiselect     | multiselectsearcher     | yes     |
| radio       | radiobuttons    | multiselectsearcher     | yes     |
| checkboxes  | multicheckboxes | multiselectsearcher     | yes     |
| text        | textfield       | textsearcher            |         |
| paragraph   | textarea        | textsearcher            |         |
| number      | float           | numberrange             |         |
| date        | datepicker      | daterange               |         |
| datetime    | datetime        | datetimerange           |         |
| user        | userpicker      | userpickergroupsearcher |         |
| users       | multiuserpicker | userpickergroupsearcher |         |
| labels      | labels          | labelsearcher           |         |
| url         | url             | exacttextsearcher       |         |

Apply, per operation:

- **create_field**: `GET /field/search?type=custom&query={name}`; a field of
  that name existing now is a failure ("so another was not created"). Then
  `POST /field` `{ name, description?, type: prefix+key, searcherKey: prefix+searcher }`.
  The new id feeds every later operation.
- **add_context**: read `GET /field/{f}/context` and
  `…/context/projectmapping`. The space having its own context now is a
  failure. With no options asked and a global context present, nothing is
  added (`done`, with a note). Otherwise
  `POST /field/{f}/context` `{ name, description, projectIds: [spaceId], issueTypeIds }`,
  then `POST …/context/{id}/option` `{ options: [{ value, disabled: false }] }`.
- **add_options**: read the context's options, add only the missing ones.
- **add_to_screen**: `GET /field/{f}/screens` once, before the first screen;
  on the screen already is `done`. Else check the tab is still there
  (`GET /screens/{s}/tabs`) and `POST /screens/{s}/tabs/{t}/fields` `{ fieldId }`.

Background the module's header records: since April 2026 Jira will not
narrow or delete a field's context for every space (CHANGE-3019), so a new
field may arrive with one, and then it shows wherever it is on a screen.

### 7.3 `work_type`

```ts
export type WorkTypeOperation =
  | { op: 'create_work_type'; name: string; description: string | null; subtask: boolean }
  | { op: 'set_icon'; avatarId: string; iconName: string }
  | {
      op: 'add_to_scheme';
      schemeId: string;
      schemeName: string;
      sharedWith: string[];
      moreShared: boolean;
    }
  | {
      op: 'map_screens';
      schemeId: string;
      schemeName: string;
      screenSchemeId: string;
      screenSchemeName: string;
      likeName: string;
    }
  | {
      op: 'map_workflow';
      schemeId: string;
      schemeName: string;
      workflowId: string;
      workflowName: string;
      likeName: string | null;
    };

export interface WorkTypePayload {
  space: { id: string; key: string; serviceDesk: boolean };
  /** `id` is null when the first operation creates the work type. */
  workType: { id: string | null; name: string; subtask: boolean };
  operations: WorkTypeOperation[];
}
```

Apply:

- **create_work_type**: `GET /issuetype`, keeping site-wide types only (a
  team-managed space's own types carry a `scope`); a name taken now is a
  failure. `POST /issuetype` `{ name, description?, hierarchyLevel: subtask ? -1 : 0 }`.
- **set_icon**: `PUT /issuetype/{id}` `{ avatarId: Number }`. Icons come
  from `GET /avatar/issuetype/system` and are named by file ("10303_bug.png" is "bug").
- **add_to_scheme**: the space's scheme now
  (`GET /issuetypescheme/project?projectId=…`) must be the one proposed;
  already in it (`GET /issuetypescheme/mapping?issueTypeSchemeId=…`) is
  `done`; else `PUT /issuetypescheme/{id}/issuetype` `{ issueTypeIds: [id] }`.
- **map_screens**: same scheme check on `/issuetypescreenscheme/project`;
  mapped to the same screens is `done`, to others a failure ("left as
  is"); else `PUT /issuetypescreenscheme/{id}/mapping`
  `{ issueTypeMappings: [{ issueTypeId, screenSchemeId }] }`.
- **map_workflow**: same scheme check on `/workflowscheme/project`. The
  scheme is read in bulk, `POST /workflowscheme/read` `{ workflowSchemeIds: [id] }`,
  which gives its `version`, `defaultWorkflow` and `workflowsForIssueTypes`.
  On that workflow already, or it being the default, is `done`. Else the
  whole mapping goes back with the type added:

```ts
const result = await jiraAdminSend(scope, access, 'POST', '/rest/api/3/workflowscheme/update', {
  id: scheme.id,
  version: scheme.version, // optimistic lock: { id, versionNumber }
  ...(scheme.defaultWorkflow.id ? { defaultWorkflowId: scheme.defaultWorkflow.id } : {}),
  workflowsForIssueTypes: workflows, // [{ workflowId, issueTypeIds }]
});
```

### 7.4 `screen_changes`

```ts
export type ScreenOperation =
  | { op: 'add_field'; fieldId: string; fieldName: string; tabId: string; tabName: string }
  | { op: 'remove_field'; fieldId: string; fieldName: string; tabId: string; tabName: string }
  | {
      op: 'move_field';
      fieldId: string;
      fieldName: string;
      tabId: string;
      tabName: string;
      position: 'first' | 'last' | 'earlier' | 'later';
    }
  | { op: 'add_tab'; name: string }
  | { op: 'rename_tab'; tabId: string; from: string; to: string }
  | { op: 'rename_screen'; from: string; to: string };

export interface ScreenChangesPayload {
  screen: { id: string; name: string };
  spaces: string[]; // keys of the spaces that show the screen, when proposed
  moreSpaces: boolean;
  operations: ScreenOperation[];
}
```

Apply reads the tabs and each tab's fields once
(`GET /screens/{s}/tabs`, `GET /screens/{s}/tabs/{t}/fields`), then keeps
that picture in step with what each operation did:

| op            | Re-check                                      | Call                                                                                     |
| ------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------- |
| add_field     | tab still there; on any tab already is `done` | `POST /screens/{s}/tabs/{t}/fields` `{ fieldId }`                                        |
| remove_field  | tab still there; not on it is `done`          | `DELETE /screens/{s}/tabs/{t}/fields/{fieldId}`                                          |
| move_field    | tab still there and the field on it           | `POST …/fields/{fieldId}/move` `{ position: 'First' \| 'Last' \| 'Earlier' \| 'Later' }` |
| add_tab       | a tab of that name is `done`                  | `POST /screens/{s}/tabs` `{ name }`                                                      |
| rename_tab    | tab still there; has the name is `done`       | `PUT /screens/{s}/tabs/{t}` `{ name }`                                                   |
| rename_screen |                                               | `PUT /screens/{s}` `{ name }`                                                            |

`remove_field` is the feature's only DELETE. It hides the field on that
screen; the field and its values stay.

### 7.5 `create_space`

```ts
export type SpaceOperation =
  | {
      op: 'create_space';
      key: string;
      name: string;
      description: string | null;
      lead: Person;
      projectTypeKey: string;
      assigneeType: string | null;
      category: { id: string; name: string } | null;
      schemes: SpaceSchemes;
    }
  | { op: 'add_role_members'; roleId: string; roleName: string; groups: Group[]; users: Person[] }
  | { op: 'add_components'; components: TemplateComponent[] }
  | {
      op: 'add_versions';
      versions: { name: string; startDate: string | null; releaseDate: string | null }[];
    };

export interface SpaceSchemes {
  issueTypeScheme: SchemeRef; // SchemeRef: { id: string; name: string }
  issueTypeScreenScheme: SchemeRef;
  workflowScheme: SchemeRef;
  fieldConfigurationScheme: SchemeRef | null; // null: the system default
  permissionScheme: SchemeRef;
  notificationScheme: SchemeRef;
  issueSecurityScheme: SchemeRef | null; // null: no issue security
}

export interface CreateSpacePayload {
  source: { kind: 'template'; id: string; name: string } | { kind: 'space'; key: string };
  workflowUsage: { count: number; more: boolean } | null;
  operations: SpaceOperation[];
}
```

A company-managed space only (`projectTypeKey` software or business), and
it runs _on_ the base's schemes; it does not get copies. Key pattern:
`/^[A-Z][A-Z0-9_]{1,9}$/`.

Apply:

- **create_space**: `GET /projectvalidate/key?key=…` (an `errors.projectKey`
  is a failure), then one call:

```ts
function createBody(operation: CreateSpaceOperation): Record<string, unknown> {
  const { schemes } = operation;
  const id = (value: SchemeRef) => Number(value.id);
  return {
    key: operation.key,
    name: operation.name,
    ...(operation.description ? { description: operation.description } : {}),
    leadAccountId: operation.lead.accountId,
    projectTypeKey: operation.projectTypeKey,
    ...(operation.assigneeType ? { assigneeType: operation.assigneeType } : {}),
    ...(operation.category ? { categoryId: Number(operation.category.id) } : {}),
    issueTypeScheme: id(schemes.issueTypeScheme),
    issueTypeScreenScheme: id(schemes.issueTypeScreenScheme),
    workflowScheme: id(schemes.workflowScheme),
    ...(schemes.fieldConfigurationScheme
      ? { fieldConfigurationScheme: id(schemes.fieldConfigurationScheme) }
      : {}),
    permissionScheme: id(schemes.permissionScheme),
    notificationScheme: id(schemes.notificationScheme),
    ...(schemes.issueSecurityScheme
      ? { issueSecurityScheme: id(schemes.issueSecurityScheme) }
      : {}),
  };
}
// POST /rest/api/3/project
```

- **add_role_members**: `GET /project/{key}/role/{roleId}`, add only who is
  missing (Jira puts a role's default members in at creation and refuses
  one twice). `POST` to the same path, in up to two calls because Jira
  takes a group by id or by name but not both:
  `{ groupId: [...], user: [accountIds] }` then `{ group: [names] }`.
- **add_components**: `GET /project/{key}/components`, then one
  `POST /component` `{ project, name, description?, assigneeType }` per
  missing one. A refusal stops the rest and names what was added before it.
- **add_versions**: `GET /project/{key}/versions`, then one
  `POST /version` `{ projectId: Number, name, startDate?, releaseDate? }` per missing one.

### 7.6 `request_type`

```ts
export interface CreateRequestTypeOperation {
  op: 'create_request_type';
  name: string;
  description: string | null;
  helpText: string | null;
  workType: { id: string; name: string };
}

export interface RequestTypePayload {
  serviceDesk: { id: string; projectId: string; projectKey: string; projectName: string };
  operations: CreateRequestTypeOperation[];
}
```

Apply (on the JSM grant today; the one client in the CLI):
`GET /rest/servicedeskapi/servicedesk/{id}/requesttype?limit=100&includeHiddenRequestTypesInSearch=true&searchQuery={name}`
(a name taken now is a failure), then

```ts
const created = await jiraAdminSend(
  scope,
  jsm,
  'POST',
  `/rest/servicedeskapi/servicedesk/${encodeURIComponent(payload.serviceDesk.id)}/requesttype`,
  {
    name: operation.name,
    issueTypeId: operation.workType.id,
    ...(operation.description ? { description: operation.description } : {}),
    ...(operation.helpText ? { helpText: operation.helpText } : {}),
  },
  { headers: { 'X-ExperimentalApi': 'opt-in' } }
);
```

What the API cannot set: the new request type gets the headset icon, the
work type's fields, and no portal group, so it stays hidden on the portal
until an admin groups it in Project settings.

### 7.7 `automation_state`, `automation_rule`, `automation_run`

All against the Automation base, the only kinds that use it.

```ts
export interface AutomationStatePayload {
  rules: { uuid: string; name: string; from: RuleState; to: RuleState }[]; // RuleState: 'ENABLED' | 'DISABLED'
}

export interface AutomationRulePayload {
  mode: 'create' | 'update';
  uuid: string | null; // null when one is created
  name: string;
  projects: { id: string; key: string }[]; // empty for a site-wide rule
  /** The rule's `updated` stamp when it was read, for an update; applying refuses a newer one. */
  updatedAt: number | null;
  /** The whole rule as the Automation API takes it. */
  rule: Record<string, unknown>;
  changes: string[]; // what an update changes, in words
}

export interface AutomationRunPayload {
  rule: { uuid: string; name: string };
  issues: { key: string; id: string }[];
  userInputs: Record<string, unknown> | null;
}
```

A rule is Jira's own JSON (`trigger`, `components`, `state`, `labels`,
`ruleScopeARIs`, `actor`, …). Renkei stores it as proposed and sends it as
stored. Scope is by ARI: `ari:cloud:jira:{cloudId}:project/{projectId}`;
none means site-wide. An issue is `ari:cloud:jira:{cloudId}:issue/{issueId}`.

| Kind         | Re-check                                                                                                        | Call                                                                                                                               |
| ------------ | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| state        | `GET /rest/v1/rule/{uuid}?redactSensitiveFields=true`; gone is a failure; already in the state is `done`        | `PUT /rest/v1/rule/{uuid}/state` `{ value: 'ENABLED' \| 'DISABLED' }`                                                              |
| rule, create | none                                                                                                            | `POST /rest/v1/rule` `{ rule }`, answers `{ ruleUuid }`                                                                            |
| rule, update | read it; gone is a failure; `updated` differs from `updatedAt` is a failure ("changed since this was proposed") | `PUT /rest/v1/rule/{uuid}` `{ rule }`                                                                                              |
| run          | read it; gone or disabled is a failure                                                                          | `POST /rest/v1/rule/manual/{uuid}/invocation` `{ objects: [issueARIs], userInputs? }`, answers a status per ARI (`SUCCESS` or not) |

Reading rules: `POST /rest/v1/rule/summary` `{ limit: 50, state?, scope?, trigger?, cursor? }`,
answering `{ data: [...], links: { next } }`.

Copying a rule into a new one strips what Jira assigns:

```ts
export function definitionForCopy(rule: Record<string, unknown>): Record<string, unknown> {
  const stripIds = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(stripIds);
    if (typeof value === 'object' && value !== null) {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(value)) {
        if (key === 'id' || key === 'parentId' || key === 'conditionParentId') continue;
        out[key] = stripIds(inner);
      }
      return out;
    }
    return value;
  };
  const copy = { ...rule };
  for (const key of ['uuid', 'created', 'updated', 'authorAccountId', 'collaborators']) {
    delete copy[key];
  }
  return { ...copy, trigger: stripIds(rule.trigger), components: stripIds(rule.components) };
}
```

and a new rule's fields are filled in at planning
(`lib/mcp-tools/jira-admin/automation-tools.ts`):

```ts
const rule: Record<string, unknown> = {
  ...base,
  name,
  description: text(args.description) || str(base.description),
  state: args.enabled === false ? 'DISABLED' : 'ENABLED',
  ruleScopeARIs: scopeArisFor(automation.cloudId, scoped),
  labels: Array.isArray(args.labels) ? args.labels.map(text).filter(Boolean) : (base.labels ?? []),
  actor:
    Object.keys(rec(base.actor)).length > 0
      ? base.actor
      : { type: 'ACCOUNT_ID', actor: automation.accountId },
  authorAccountId: automation.accountId,
  canOtherRuleTrigger:
    typeof base.canOtherRuleTrigger === 'boolean' ? base.canOtherRuleTrigger : false,
  notifyOnError: str(base.notifyOnError) || 'FIRSTERROR',
};
```

Creating a rule has no "name taken" check, so it is the one create that is
not safe to run twice. Deleting a rule is not offered.

### 7.8 `request`

`payload: { description }`. A free-text ask from someone without the
operator role. It cannot be approved (the queue's `UPDATE` excludes the
kind). An operator builds a real proposal passing its id as `replaces`,
which closes it as "An operator turned this into a proposal (id)", or
declines it with a note.

---

## 8. Every Jira endpoint the feature touches

On the site URL unless marked as the Automation base.

Writes (all at apply time):

```
POST   /rest/api/3/field
POST   /rest/api/3/field/{f}/context
POST   /rest/api/3/field/{f}/context/{c}/option
PUT    /rest/api/3/field/{f}/context/{c}/option
PUT    /rest/api/3/field/{f}/context/{c}/option/move
POST   /rest/api/3/screens/{s}/tabs
PUT    /rest/api/3/screens/{s}
PUT    /rest/api/3/screens/{s}/tabs/{t}
POST   /rest/api/3/screens/{s}/tabs/{t}/fields
DELETE /rest/api/3/screens/{s}/tabs/{t}/fields/{f}
POST   /rest/api/3/screens/{s}/tabs/{t}/fields/{f}/move
POST   /rest/api/3/issuetype
PUT    /rest/api/3/issuetype/{id}
PUT    /rest/api/3/issuetypescheme/{id}/issuetype
PUT    /rest/api/3/issuetypescreenscheme/{id}/mapping
POST   /rest/api/3/workflowscheme/update
POST   /rest/api/3/project
POST   /rest/api/3/project/{key}/role/{roleId}
POST   /rest/api/3/component
POST   /rest/api/3/version
POST   /rest/servicedeskapi/servicedesk/{id}/requesttype          (X-ExperimentalApi: opt-in)
POST   /rest/v1/rule                                              (Automation base)
PUT    /rest/v1/rule/{uuid}                                       (Automation base)
PUT    /rest/v1/rule/{uuid}/state                                 (Automation base)
POST   /rest/v1/rule/manual/{uuid}/invocation                     (Automation base)
```

Reads (planning and the re-checks at apply):

```
GET  /rest/api/3/myself
GET  /rest/api/3/mypermissions?permissions=ADMINISTER,ADMINISTER_PROJECTS
GET  /rest/api/3/project/{keyOrId}[?expand=lead,issueTypes]
GET  /rest/api/3/project/search
GET  /rest/api/3/projectvalidate/key?key=
GET  /rest/api/3/project/{key}/role          and /role/{id}
GET  /rest/api/3/project/{key}/components    /versions
GET  /rest/api/3/project/{key}/permissionscheme   /notificationscheme   /issuesecuritylevelscheme
GET  /rest/api/3/role
GET  /rest/api/3/user?accountId=   /user/search?query=   /group/bulk?groupName=
GET  /rest/api/3/field/search?type=custom&query=
GET  /rest/api/3/field/{f}/context   /context/projectmapping   /context/issuetypemapping
GET  /rest/api/3/field/{f}/context/{c}/option
GET  /rest/api/3/field/{f}/screens
GET  /rest/api/3/screens?id= | ?queryString=
GET  /rest/api/3/screens/{s}/tabs   /tabs/{t}/fields   /availableFields
GET  /rest/api/3/screenscheme?id= | ?expand=issueTypeScreenSchemes
GET  /rest/api/3/issuetype
GET  /rest/api/3/avatar/issuetype/system
GET  /rest/api/3/issuetypescheme?id=   /issuetypescheme/project?projectId=   /issuetypescheme/mapping?issueTypeSchemeId=
GET  /rest/api/3/issuetypescreenscheme?id=   /project?projectId=   /mapping?issueTypeScreenSchemeId=   /{id}/project
GET  /rest/api/3/workflowscheme/{id}   /workflowscheme/project?projectId=   /workflowscheme/{id}/projectUsages
POST /rest/api/3/workflowscheme/read                              (a read Jira only answers to POST)
GET  /rest/api/3/workflows/search?queryString=
GET  /rest/api/3/fieldconfigurationscheme?id=   /fieldconfigurationscheme/project?projectId=
GET  /rest/api/3/permissionscheme/{id}   /notificationscheme/{id}
GET  /rest/api/3/issue/{key}?fields=id
GET  /rest/servicedeskapi/servicedesk/{key}
GET  /rest/servicedeskapi/servicedesk/{id}/requesttype
POST /rest/v1/rule/summary                                        (Automation base)
GET  /rest/v1/rule/{uuid}?redactSensitiveFields=true              (Automation base)
```

---

## 9. What a CLI has to carry over, and what it can drop

**Carry over**

- **Plan against the live site, by name.** A repository cannot hold ids:
  they differ per site and a stored id is exactly what goes stale. Today a
  proposal lives at most 24 hours between its read and its apply; a file
  in a repository lives for months. So the CLI's input should be what the
  propose tools take (names, keys, values), and the name-to-id step should
  run inside the CLI on every run.
- **The re-check before each write, and "already there is done".** With
  those, a re-run of a half-finished deploy is safe, which a pipeline
  needs and today's job deliberately avoids.
- **Ordered operations, stop at the first failure, a result per operation
  in plain words.** It maps directly onto a CI log and an exit code:
  `applied` 0, `partial` and `failed` non-zero.
- **Reach, and the explicit flag for shared things.** The other spaces on
  a screen or a scheme are the main way an admin change surprises
  someone. In a file it is a field (`sharedScreens: true`); in a pull
  request it is a line in the plan output.
- **Never guess between two matches**, and refuse rather than create a
  second field or work type of a name.
- **No deletes**, apart from taking a field off a screen.

**Changes shape**

- **Credentials.** One API token client (section 6) in place of three
  grants. The scope gate goes away; the preflight on the account's own
  permissions takes its place.
- **Who acts.** Today the change runs as the approving operator. In a
  pipeline it runs as a service account, and the pull request's approval
  is the record of who agreed.
- **The site check.** `cloud_id` on the row becomes the site in the
  environment's configuration; a file should not name a site.
- **Rate limits.** The client does not retry a 429. A pipeline applying
  many files at once should honour `Retry-After`.

**Can be dropped**

The row and its states, expiry, the queue, the heartbeat and the sweep,
the review page, operator notifications, the org gate, and the `request`
kind. A pipeline run, a pull request and its review replace each.

**Does not fit a deploy**

- `automation_run` is an action on named issues, not configuration. It is
  a command to run by hand (`jira automation run <rule> <issue…>`), not
  something a merge should repeat.
- `create` for an automation rule is not idempotent as written. A CLI
  needs its own match (by name within the rule's scope) to decide between
  create and update.

**A possible command set**, one per kind, each with `--plan` (print the
operations and reach, write nothing) as the default and `--apply`:

```
jira field options <field> [--space K | --context C] --add … --rename a=b --disable … --enable … --sort
jira field ensure  <name> --type select --space K [--options …] [--work-types …] [--tab T] [--shared-screens]
jira worktype ensure <name> --space K [--icon bug] [--like Task] [--workflow W] [--shared-scheme]
jira screen change <screen> --add field[:tab] --remove … --move … --add-tab … [--shared-screens]
jira space create  <KEY> --name … --lead … (--like-space K | --template file) [--members …]
jira requesttype ensure <name> --space K --work-type T
jira automation push <rule.json> [--spaces K,…] [--enabled]     # create or update by name
jira automation state <rule…> --enabled|--disabled
jira automation run <rule> <ISSUE-1 …>
jira whoami                                                      # the account and what it may administer
jira pull <space>                                                # export what is there, to start a repository from
jira apply <dir>                                                 # every file in a directory, in a fixed order
```

With that, the pipeline building block is thin: install the CLI, read the
site, email and token from the environment's variables, run `jira apply --plan`
on a pull request and `jira apply` on merge, the way the two Salesforce
blocks wrap `sf`.
