# Code workspaces — design

Written with the change that built them. The sandbox connector
([`sandbox-connector-design.md`](./sandbox-connector-design.md)) gave an
agent a scratch space and a browser; this adds the third thing a person
working with a model wants from a sandbox — **a repository to work in**,
the way Claude Code works in a checkout: look around, search, read, edit,
run the space's own commands, commit, push, open a pull request.

## What a person sees

A **Code** section in the app menu, beside Chat, where the organization
has turned code workspaces on (Settings → Sandbox; the sandbox worker
checks the same setting per request). It holds **code spaces** — a chat space with a
repository on it, kept apart from ordinary chats:

- **New code space** asks for a name, one of your Bitbucket
  repositories (a picker fed by your own grant; a branch, optional), the
  text of a `.env` — pasted as it is — and instructions. Creating it
  starts the clone; the space page follows it until it reads _Ready_.
- **The space page** is tabs, like a chat space's. **Chats**, what
  it opens on, has the repository and its checkout in a strip, with a
  link to the space's Environments page (its pipelines, runs and
  variables, by branch; below), over the chats. **Repository** has the
  pull requests, commits and services cards, the environment as names
  (replace by pasting a `.env` again, remove one) and the README.
  **Knowledge** and **Settings** are what a chat space's page has:
  instructions, files, memory; the model, tool permissions, Delete.
  Values are never shown again, to anyone.
- **New chat** starts a chat in the space. Its chats are listed on the
  space's page, the first thing it shows, and among the person's
  chats in the app menu — marked with the Code glyph and naming the
  space beneath the title, so they are told apart from ordinary chats
  and from chats in chat spaces at a glance.
- **The checkout is prepared when a chat is created or opened**, not on
  its first message: creating a chat in a code space and opening one
  (`POST /api/chat/chats`, `GET /api/chat/chats/[chatId]`) start the
  space's clone, when there is none, and the chat's worktree behind the
  answer (`lib/code/checkout.ts`), so the first turn usually finds the
  tools ready. A turn that arrives first runs the clone step as before,
  but waits only a few seconds: past that it hands the wait to the
  background, tells the model to say the repository is still being
  checked out and end its turn, and when the checkout settles a note turn
  wakes the chat — "Checkout ready: … carry on" (or why not) as a line
  in the thread, opened as the person the way a task wait fires
  (`lib/chat/tasks/wake.ts`), retried while the chat is mid-turn. A wake
  lives in the process that promised it; a restart loses it, and the
  next message does what a first turn always did.
- **A worktree per sub-agent.** A `code_delegate` sub-agent that changes
  things gets a worktree of its own for its run (`lib/code/tools.ts`,
  `subagentCheckout`): the `worktree` verb with `startLocal` naming the
  chat's current branch, so the new branch
  (`<chat's branch>-sub-<delegation id>`) starts at the chat's last commit
  rather than the remote's. Sub-agents started in one reply run at once,
  each in its own; when one reports, what it left uncommitted is committed
  on its branch, the worktree is deleted, and the orchestrator merges the
  branch into the chat's. A run cut short by a restart leaves its worktree
  for the worker's sweep and its commits on the branch.
- **A worktree per chat.** Any number of chats in a space work at once.
  The space's clone is its **base**, which no chat edits; each chat
  works in a `git worktree` of it, on a branch of its own
  (`renkei/<last 12 hex of the chat id>`), made on the chat's first turn —
  or earlier, by its owner's first write from the code pane — and recorded
  on `chats.workspace_id` (migration 158; `lib/code/worktree.ts`,
  `startChatWorktree` in `lib/code/spaces.ts`, the worker's `worktree`
  verb). It is a `sandbox_workspaces` row of its own (`parent_id` names the
  base), so every worker verb already addresses it by id; it shares the
  clone's object store, so making one takes moments and costs only its
  working files. The remote is fetched first with the chatting person's
  grant, so the chat starts from where the default branch is now, not from
  the clone; without a usable grant it starts from the clone. Edits,
  uncommitted files, branch switches and `code_run` in one chat are
  invisible to the others; work travels between them as it does between
  people — committed, pushed, merged. A new chat is never refused for
  another's running reply. The base is left on a detached `HEAD` so any
  worktree may check out the branch the clone began on. Deleting a chat
  deletes its worktree (best effort; the worker's sweep takes what that
  misses); deleting or re-cloning the space takes every worktree of it,
  and a chat whose worktree is gone is given a new one on its next turn
  (the branch outlives the worktree, so the work committed there is checked
  out again). Previous chats stay listed and readable and are no different
  from the latest — `chat_recall_chats`
  (`apps/web/lib/chat/recall-tools.ts`) still reaches what another chat
  found, tried or decided, in the space's own chats and nothing outside
  it. The code pane's routes are reached through the chat
  (`/api/code/spaces/[spaceId]/chats/[chatId]/files`, `/tree`, `/diff`,
  `/commit`, `/push`, `/discard`, `/branch`, `/lsp`): anyone who can read
  the space may look in a chat's worktree, only the chat's owner changes
  it; the space-level addresses of the same routes work on the base clone.
  Chat spaces are untouched.

In such a chat the model has the `code_*` tools (below) bound to the
chat's worktree and a brief in its system prompt on how to work in
one; Jira, Confluence and the rest of the person's connectors are there
beside them as always, so "fix PROJ-123 and open a PR" is one
conversation. The tools exist nowhere else — not in other chats, not on
the MCP surface — because they name no workspace: the chat's worktree is
the workspace.

The clone and the environment belong to the **space**, not to
whoever is chatting: the worker scopes them — and every worktree of the
clone — by the subject `code-space:<id>`, so every member works from one
clone with one environment, and the worker's per-caller isolation becomes
per-space isolation. What is personal is the credential: a push or pull spends the
chatting person's own Bitbucket grant, and a commit is authored as them.

## The tools

Local tools of the chat (`apps/web/lib/code/tools.ts`), added to a turn
when the space's checkout is ready (`lib/code/turn.ts`):

| Tool                             | Kind | What it does                                                                                                     |
| -------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------- |
| `code_ls`                        | Read | One directory's entries.                                                                                         |
| `code_find`                      | Read | Paths matching a glob (`.gitignore` honoured).                                                                   |
| `code_grep`                      | Read | Regex search of contents, as `path:line: text`.                                                                  |
| `code_read_file`                 | Read | A file's text with line numbers, in line ranges.                                                                 |
| `code_write_file`                | Act  | Create or replace a file.                                                                                        |
| `code_edit_file`                 | Act  | Replace one exact snippet (must be unique, or `replaceAll`).                                                     |
| `code_delete_file`               | Act  | Remove a file, or a folder and everything under it.                                                              |
| `code_move_file`                 | Act  | Rename or move a file or folder; refuses an existing destination.                                                |
| `code_run`                       | Act  | A bash command in the checkout, with the space's environment; exit code and both streams.                        |
| `code_git_status`                | Read | Branch, changed files, a diff summary or the full diff, recent log.                                              |
| `code_git_commit`                | Act  | Stage (all or listed paths) and commit as the person, optionally on a new branch.                                |
| `code_git_push`                  | Act  | Push the current branch to origin with the person's grant; `forceWithLease` after a rebase, never a plain force. |
| `code_git_pull`                  | Act  | Fast-forward from origin, or fetch and switch to another remote branch.                                          |
| `code_git_log`                   | Read | The history as records: a revision or range, paths, `grep`/`author`, paged.                                      |
| `code_git_fetch`                 | Act  | Fetch origin (one branch or all) with the person's grant; `prune`.                                               |
| `code_git_branch`                | Act  | List local and remote-tracking branches; create, switch (a remote one by name), delete.                          |
| `code_git_rebase`                | Act  | Rebase onto a revision; stops on conflicts and names the files; continue, skip, abort.                           |
| `code_git_merge`                 | Act  | Merge a revision in (`--no-ff`, squash, a message); the same conflict shape.                                     |
| `code_git_reset`                 | Act  | Move the branch (soft, mixed, hard, keep) or unstage paths.                                                      |
| `code_git_stash`                 | Act  | Push, list, show, pop, apply, drop — by position.                                                                |
| `code_git_clean`                 | Act  | Remove untracked files; a dry run unless `dryRun: false`; `ignored` for ignored ones too.                        |
| `code_git_sparse_checkout`       | Act  | Narrow the working tree to named directories (cone mode), add, list, disable.                                    |
| `code_env_names`                 | Read | The names of the space's environment variables — never a value.                                                  |
| `code_pipeline_variables`        | Read | The variables the host's pipelines get (repository and environments); secured ones by name, value omitted.       |
| `code_pipeline_set_variables`    | Act  | Add, change or remove plain pipeline variables by name; never a secured one, never a secret-looking name.        |
| `code_salesforce_pull`           | Act  | Pull named metadata from a Salesforce org, on the person's admin connection, into the checkout as DX source.     |
| `code_salesforce_setup_pipeline` | Act  | Put the Salesforce check and deploy blocks on each environment's branch; opens the pipeline's pull requests.     |
| `code_service_*`                 |      | Containers beside the checkout, where the deployment offers them — see "Services" below.                         |
| `code_preview_*`                 |      | The space's own server, run in the checkout and served through the app — see "Previews" below.                   |

A pull request is `bitbucket_create_pull_request`, as before. The worker
verbs behind these (`/v1/workspaces/*`, `/v1/env/*` on
`apps/worker-sandbox`) are reachable only from the web app with the
bearer key; nothing on the MCP surface reaches a checkout.

**The rest of git** (`apps/worker-sandbox/src/git-verbs.ts`, the tools in
`apps/web/lib/code/git-tools.ts`) keeps the "curated verbs" line rather
than opening `git` in `code_run`: every argument passes a validator in
`@renkei/connector-sandbox` first — a revision is a branch or tag name,
`origin/<branch>`, a head or a hash with `~N`/`^N` steps and never an
option (`validateGitRevision`, `validateGitRange` for `a..b`), a path is
inside the checkout, a stash is a position — and a remote operation
(`fetch`, `push`) spends the person's own grant for one call as before.
Rebase and merge are shaped for how a developer finishes one: the answer
says `completed`, or `inProgress` with the `conflicts`, and the same verb
takes `continue` (the resolved files are `git add`ed by the worker — the
model has no add of its own, it edits with the file tools), `skip` and
`abort`; `git-status` reports an operation left half-done and the files
still in conflict, so the next turn sees it. Nothing opens an editor
(`GIT_EDITOR=true`). `reset --hard` and `clean` discard work, and the tool
descriptions say so; `clean` is a dry run unless told otherwise. After a
rebase the remote branch must be replaced, so `git-push` takes
`forceWithLease` — `--force-with-lease`, which refuses when the remote
moved since the last fetch — and a plain `--force` is still nowhere. A
sub-agent (`code_delegate`) has the rest of git as a developer would —
fetch, branches, log, stash, rebase, merge, sparse checkout — and is not
offered what publishes or throws work away (push, reset, clean) or what
runs beside the checkout (services, previews): those are the
orchestrator's call.

**Sparse checkouts.** `clone` takes `sparsePaths` (`git clone --sparse`,
then `sparse-checkout set --cone`), so a monorepo space's checkout holds
one app's directories and the root's files; a worktree made of it
inherits the patterns (git copies them on `worktree add`), and
`code_git_sparse_checkout` narrows or widens a worktree on its own
(per-worktree config, so the base and the other chats are untouched).
History and objects are whole either way; only the working tree is
narrowed. Two verbs
serve the page rather than the model: `git-diff` (the working tree
against HEAD, untracked files included, with per-file counts) and
`git-show` (one commit by its hash — never a ref — with its header, its
diff against its parent, and where it stands: `pushed` when any remote
branch holds it, `inHead` when the current branch's history does), both
behind `…/code/spaces/[spaceId]/diff`, the latter with `?commit=`.

## Why a shell, after "curated verbs, not a shell"

The sandbox design doc drew a hard line: every verb is one bounded thing
the worker does, never an arbitrary command. `code_run`
crosses it on purpose, because a repository's own commands — its test
runner, its build, its package manager, its linter — are the whole point
of working in a checkout, and there is no curated verb for "whatever
this space's `Makefile` says". So the line moves from _what_ runs to
_who runs it and where_, and that is where the containment now lives.

## Containment

**Who.** The sandbox image's entrypoint (`docker/sandbox-entrypoint.sh`)
keeps the worker as root only when workspaces are enabled, and only so
that every command it starts for a caller can be dropped with `setpriv`
to **that caller's own unprivileged uid** — derived from the worker's
`(tenantId, subject)` scope (`execUidFor`), which for a code space is
the space itself, stable across restarts, far above any system
account — with no supplementary groups, no capabilities, and
`no-new-privs` so a setuid binary cannot climb back. The worker itself
does nothing as root but spawn, chown and read.

**Where.** A second volume (`SANDBOX_WORKSPACES_DIR`, default
`/workspaces`, mode 0711) holds `<tenant>/<sha256(scope)>/` per space
at 0700, owned by its uid, with a `home/` (caches, dotfiles) and its
checkout, named by id, never by repository. The staged-file
disk (`/data`) is root's, and the worker sets `umask 077` at boot, so
nothing it creates from then on is readable by any caller's uid. One
caller's `cat` of another's checkout, or of `/proc/<worker>/environ`
(the database URL, the bearer keys), is a permission error.

**What it may do to the machine.** Every command runs behind a prelude
that caps its process count (per uid, so a fork bomb stops at the
caller's own ceiling), the largest file it may write, and core dumps;
each has a wall-clock limit (two minutes by default, ten at most) after
which its whole process group is killed; output is bounded in memory and
clipped head-and-tail for the model. A command is also killed when its
caller goes away — the chat turn behind it was stopped, and the request
dropped — and when the worker itself is told to stop: on SIGTERM the
worker turns new requests away (503 `shutting_down`), kills every
command in flight and answers each with `interrupted: true`, which
`code_run` renders as "INTERRUPTED … run it again" rather than as a
failure of the command's own; a read the web app makes while the worker
is restarting is retried for a few seconds (`@renkei/sandbox-client`),
a command or a write never. A checkout that grows past its limit
refuses further commands until something is deleted. The limit is the org
setting `sandboxWorkspaceMaxBytes` (default 8 GB, Admin → Settings); a
space member may ask for more, and an admin's approval raises that
space's limit only (`sandbox_size_requests`, `getWorkspaceLimitBytes`).

**Paths.** A caller-supplied path is validated (relative, no `..`, no
control characters, nothing written under `.git`) and then resolved and
checked again against the checkout's real path, so a symlink in the
repository cannot aim a read or a write outside it. Searches run as the
caller through ripgrep; reads and writes are the worker's, behind that
check.

**Network — the honest gap.** A command has the container's network,
because `pnpm install` and a test against a sandbox API need it, and the
browser's egress proxy cannot be forced on an arbitrary process. Nothing
a command can reach is protected by network position alone (every worker
takes a bearer key; Postgres a password; none of those are in a
command's environment), but a deployment with workspaces enabled should
still put the sandbox worker on its own network with a route out and no
route to the other services — the compose file says so beside the
service. Per-command network namespaces are the next step if that
placement is not enough — and they are what `sandbox_run_python`
(`sandbox-connector-design.md`) already uses, since a script over a
person's staged files needs no network at all: the same runner, with
`isolateNetwork` set, starts the interpreter under `unshare --net`
before the uid drop where the container may.

**Without root** (a developer's checkout, `pnpm dev`), commands run as
the worker's own user with no per-caller isolation; startup logs that
plainly. Fine for one person; wrong for a shared deployment.

## The `.env`: the model sees names, never values

A space's commands need credentials — a registry token, a database
URL, an API key — and a credential in a tool result is a credential in
a transcript. So, as with browser secrets, values go around the model:

- **Supplied on the space, never over MCP.** The `.env` is pasted when
  the space is made and replaced from its page
  (`/api/code/spaces/[spaceId]/env`), with the
  person's own session. It is parsed in the web app (`parseDotenv`:
  comments, `export`, quotes, multi-line double-quoted values) and only
  the pairs travel on; lines that were not variables are reported back.
  `code_env_names` lists names.
- **Sealed by the worker, under its own key.** A value passes through
  the web app once, on the way in, and the worker seals it
  (`sandbox_env_secrets`, an `env1.` envelope over `@renkei/crypto`'s
  secretbox) under `SANDBOX_ENV_SECRETS_KEY` — a key the web app does
  not need to hold — falling back to `TOKEN_ENCRYPTION_KEY` for a
  one-key deployment. Nothing can read it back but the worker, at exec
  time, into that one process's environment. Replacing the `.env`
  replaces the whole set on the worker (`env/replace`), so what the
  space's commands see is always exactly what was last pasted.
- **Scrubbed from every answer.** The worker opens the caller's values
  once per request and runs every string it returns for a workspace —
  command output, file text, grep lines, git's own messages — through
  the browser secrets' `scrubSecretValues`, in every spelling that scrub
  knows. A command that prints its environment, or writes a token into a
  file a later read picks up, answers with the mask.
- **Not overridable where it would matter.** `PATH`, `HOME`,
  `LD_PRELOAD`, `NODE_OPTIONS`, `GIT_CONFIG_*` and their kin are refused
  as names: a value there would change what runs, not what it is told.

What a command does with a value it was given — sends it to the service
it is for — is, of course, the point.

## Pipelines: by branch, on a page of their own, never a chat tool

A pipeline file lives on a branch, in version control. So a code
space's pipelines hang from its branches, on its **Environments** page
(`/code/[spaceId]/environments`,
`apps/web/app/(app)/code/_components/environments-page.tsx`):

What that page shows belongs to the **repository**, not to the space
(`ci_repositories`, migration 255; `apps/web/lib/ci/repository.ts`). The
pipeline file is in the repository and deploys what the repository holds,
so two people with a code space each on one repository see one list of
environments, one pipeline per branch, one deployment history and one
health token per environment, and a change either makes is the other's
too; the page says when other spaces are on the repository. The space
itself — its checkout, chats, instructions, memory and `.env` — stays its
owner's unless they share it.

A space only names its repository, and anyone can type a name. So a
space shows what its repository keeps once its **owner was seen to read
the repository on its host** with their own connection
(`ci_repository_readers`): asked when the space is made, and again when
the owner opens the page or a chat tool reaches for the pipeline and the
last sighting is a day old. A host that cannot be asked does not turn
away an owner seen within the week; one refused for longer is forgotten.
People a space is shared with see it on the owner's standing, as they see
the rest of the space. A deployment or health change notifies the people
of every such space on the repository, each once, about their own space
(`apps/worker/src/deployments/changes.ts`).

- **Environments.** The repository's environments are named here —
  production, and whatever else it calls them — and each is assigned the
  branches of the repository that deploy it. Exactly one is the
  production environment and it holds one branch (assigning another
  replaces it); any other holds as many as it likes; a branch sits in one
  environment; only branches the remote has can be assigned.
  `apps/web/lib/ci/environment-rules.ts` holds these rules for the page's
  model and the route that saves the list alike (`ci_environments`,
  migration 191).
- **A branch's Pipeline.** Picking an environment and one of its branches
  shows that branch's pipeline: built from the organization's building
  blocks, by hand or with the assistant, as the pull-request checks and
  the steps that deploy the environment the branch is assigned to. One
  pipeline per repository and branch (`ci_pipelines`); its pull request goes
  against that branch, and the assistant reads the repository at it.
- **A pipeline written elsewhere.** A branch that already has a pipeline
  the builder did not write — a `bitbucket-pipelines.yml` or GitHub
  workflows from another editor, or from before the space came to
  Renkei — and nothing saved for it here opens on that file instead
  (`existing-pipeline.tsx`): the file as it is, an editor that commits to
  the branch, and the assistant working on the file as text (it proposes
  the whole file edited; the person reviews and commits it). The builder
  is one explicit choice away and says what it does to the file: on
  Bitbucket its pull request replaces it, on GitHub it adds a workflow
  beside the others. "Get the report step" gives the few lines that let a
  hand-written pipeline say what it deployed, and records how the host's
  tokens name the repository (`ci_repositories.repo_key`), which is how
  such a report finds the repository it is recorded for.
- **A branch's Runs.** The host's recent runs of that branch (state, who,
  when, how long — each opening on the host, where the steps and logs
  are), whether the host runs pipelines for the repository at all, and
  the pipeline file (Bitbucket) or workflow files (GitHub) on the branch,
  with an editor that commits to it with the person's own grant.
- **Variables.** The repository's variables, which every run gets, and
  the picked environment's — the host's deployment environment of the
  same name, made on the host when a variable is first saved for it. A
  set is rows: a name, a value, and a lock that saves it as a secret (a
  Bitbucket secured variable; a GitHub secret, sealed to the repository's
  key in `apps/web/lib/code/sealed-box.ts`). Rows are typed in, or read
  from a `.env` file picked or pasted on the page, which is parsed in the
  browser; nothing is sent until Save, which goes to
  `/api/code/spaces/[spaceId]/variables` and from there to the host
  (`apps/web/lib/code/host-variables.ts`). A secret's value never comes
  back: its row shows the name, and a typed value replaces it.
- **What runs there.** Each deploy step of a pipeline built from blocks
  reports to Renkei, signed by the host; the environment shows the commit
  that runs and its history.
- **How it is.** Optional, and the application developer's to implement:
  an editor issues a health token for an environment (shown once; kept as
  a SHA-256 hash in `ci_health_checkins`, migration 193), and the
  application POSTs its status to `/api/health/check-in` with it —
  `starting`, `healthy`, `degraded`, `error` or `stopping`, with an
  optional message, version, `sentAt` (its own clock, so time on the
  network is not counted) and `nextCheckInSeconds` (60 minutes when left
  out). Renkei never calls the application: lateness is read from the last
  check-in and the clock (`apps/web/lib/ci/health-rules.ts`) — overdue is
  potentially failing, three missed in a row is failed — so there is no
  poller and no outbound request. An environment that never checked in
  shows nothing. The token can be saved to the host as the environment's
  `RENKEI_HEALTH_TOKEN` secret beside `RENKEI_HEALTH_URL`, through the
  variables route; a code chat is told the interface (the chat's system
  prompt) and never sees a token.
- **Telling people.** A deployment reported, or an environment's health
  becoming something else, is a _change_ (`packages/ci-blocks/src/changes.ts`):
  the report route raises one per status a run reaches, a check-in raises
  one when it says something new, and the worker's sweep
  (`apps/worker/src/health/deployment-health.ts`, every minute) raises one
  when an application goes quiet — overdue, three missed, or stopped. The
  environment's row keeps the state last announced (`announced_state`,
  migration 194), moved by compare-and-set, so each state is announced
  once whoever notices it. A change rides the events queue
  (`deployments/deployment.changed`, `deployments/health.changed`) to
  `apps/worker/src/deployments/changes.ts`, which tells the space's
  owner and everyone it is shared with — only those with a Bitbucket or
  GitHub connection — as their Preferences say (the Deployments card: a
  failed deployment and an application that failed, stopped or reports a
  problem are on by default; a successful deployment, an overdue
  check-in and a recovery are off), and wakes their agents that listen
  (the trigger catalog's `deployments/*` events; a trigger ticks which
  statuses or states wake it — and, for health, which state it left — and
  can keep to an environment and a space by name, all checked before a
  run is started, so a change it does not care about costs nothing). A chat or an agent reads how the
  spaces stand with `deployments_status` and `deployments_history`
  (`apps/web/lib/mcp-tools/deployments`): read-only, Renkei's own rows,
  registered only for someone with a code host connection. A change
  carries no variable, token or request body.

The space page carries only a link to it, so it stays about the
repository. The page exists to make CI/CD the path of least resistance:
it says what is missing and what to do about it, and the variables are
set where the person already is.

The split follows the `.env`'s rule. The **YAML is a file**: a chat can
write and commit it with the code tools, and a chat can run, watch and
stop pipelines through the host's tools. The **switch and the secrets
are not tools**, and are never to be: a pipeline variable is where a
deploy key or a registry token lives, and a value the model can set is a
value in a transcript. A chat reads and sets the plain variables only
(`lib/code/pipeline-tools.ts`); secrets are written on the page with the
person's own grant, a value travels to the host once and is never
echoed, and the host keeps it to itself. No model takes part in a save.
The audit log records the names and where they live, never a value.

Two Bitbucket scopes sit under it beyond a code space's own three
(`apps/web/lib/atlassian-scopes.ts`): the switch stands on
`repository:admin` (the admin bundle, off by default), the variables on
`pipeline:variable` — a checkbox of its own, "Set pipeline variables",
that no `bitbucket_*` tool maps to (`mcp-tools/bitbucket/scopes.ts`), so
granting it registers nothing for the model. On GitHub both stand on the
Configure Actions capability. A connection narrowed away from one is
told so in the Connectors page's words before the host is asked. Not on
the page, on purpose: workspace-wide variables (a workspace's secrets
are not one space's to edit), SSH keys, schedules and caches — the
host's own UI, linked from the Runs tab, keeps those.

## Git credentials

A clone, pull or push spends the acting person's own Bitbucket grant —
the creator's for the clone, the chatting person's for a push or pull:
the web app resolves the token (the same resolver the `bitbucket_*` tools use,
the same requested ∩ granted scope check — `repository` to clone or
pull, `repository:write` to push), turns it into git's Basic
`x-token-auth` header, and hands the worker that header in the request
body for one call. The worker puts it in that one git process's
environment as an `http.extraheader` config entry — never in argv (a
`ps` away), never in `.git/config` (at rest on the volume) — and it is
gone when the process exits. The stored remote URL carries no
credential, so `git fetch` typed into `code_run` fails by
design; the git tools are the way to reach the remote.

Commits are authored as the person: their org email when the identity
knows it, else a no-reply address on their Bitbucket username.

## Lifetime and limits

| Bound                            | Value                                                |
| -------------------------------- | ---------------------------------------------------- |
| Clones per space                 | 1 (a new clone replaces it, and takes its worktrees) |
| Worktrees per space              | one per chat (50 per space at once)                  |
| Lifetime since last use          | 7 days (the worker's sweep)                          |
| Checkout size                    | 8 GB (org setting; per-space approval may raise it)  |
| Default clone depth              | 100 commits (`depth: 0` for all)                     |
| Command timeout                  | 2 min default, 10 min max                            |
| Command output to model          | 30k chars default, 100k max                          |
| Processes per space              | 512 (RLIMIT_NPROC)                                   |
| Largest file a command may write | 512 MB (RLIMIT_FSIZE)                                |
| Environment variables            | 50 per space, 8 KB each                              |

A workspace's row (`sandbox_workspaces`, migration 101) is the metadata
half; the sweep that retires expired staged files retires expired
checkouts the same way — bytes first, then the row. A clone that never
finished (a crash mid-clone) sits in `cloning` until its lifetime lapses.
A ready row whose directory is gone — the container recreated without
the workspaces volume mounted, the directory removed by hand — is marked
`failed` the first time a verb reaches for it, with a message that says
it will be cloned again. The chat does that itself, mid-turn: the model
has no clone tool, but every `code_*` tool is wrapped (`lib/code/tools.ts`)
so that a "not ready" answer re-reads the space, adopts a newer clone
if another chat already made one, otherwise clones again with the
chatting person's grant, waits for it as the turn's first step would,
and runs the same call again in the new checkout — saying so at the top
of its answer. One clone is shared by every tool that hits the wall at
the same time. After two consecutive losses in one turn the tools stop
trying and every call answers the same refusal, telling the model to
stop and tell the person: a checkout that keeps vanishing is the
worker's volume, not something another clone fixes. The next turn's
prelude starts afresh. The base clone under a chat's worktree is lost
the same way and shows it differently: no verb reaches for the base
itself, so its row reads ready until a worktree is asked of it. The
worker marks it `failed` then too, and the web app — at the start of a
turn, in the background preparation and in the tools' recovery alike
(`worktreeOfBase` and `baseLost`, `lib/code/checkout.ts`) — clones the
base again on that answer rather than leaving the space unusable until
someone clones it by hand. Starting a clone (`startSpaceClone`) keeps
to one space, one checkout: it drops every other clone the worker
holds for the space, so clones left behind by a request that never
recorded one cannot add up to the worker's limit of three, and joins a
clone of the same repository and branch another request started in the
last ten minutes. The model also has `code_clone`, a probe that
reports the checkout present or, through the same wrapper, brings it
back — it never re-clones a checkout that is there. The worker's "gone"
answer says whether it has the space's other files (this checkout
alone was removed) or none at all (a worker without the volume, or a
second instance behind one address), names itself (hostname, uptime),
and every workspace it describes carries `worker` for the same
comparison. Replicas of the worker on one host are fine when they share
both named volumes — nothing about a checkout lives in memory, every
verb reads the disk — and each replica's sweep removes only bytes it can
see (DEPLOYMENT.md, "More than one sandbox replica"); a clone whose directory is missing straight after `du`
measured it is marked failed rather than ready; before that check every such verb answered a bare
`spawn setpriv ENOENT`, Node's word for a working directory that is not
there, which reads as a missing binary. The worker also proves at boot,
when it is root, that setpriv can drop a command to another uid, and
refuses to start otherwise.
The code space (`spaces` with `kind = 'code'`, migration 102)
keeps a soft reference to its checkout; when the worker no longer has
it, the space page says so and offers to clone again, and the chat's
prompt says the tools are not available until it is.

## Services: a container beside the checkout

A space's tests usually need something running — a database, a
cache, a broker — and a checkout on its own has none. So a space may
start **services**: containers the sandbox worker runs beside the
checkout, from images the organization allows, reachable from every
command the space runs. The organization's **Code space services**
switch (Settings → Sandbox; with workspaces on, and the worker given a
Docker engine — DEPLOYMENT.md) puts four tools in a space's chat:

| Tool                 | Kind | What it does                                                                 |
| -------------------- | ---- | ---------------------------------------------------------------------------- |
| `code_services`      | Read | What is running: name, image, status, address, the variables it sets.        |
| `code_service_start` | Act  | Pull an allowed image, start it on the services network, answer its address. |
| `code_service_logs`  | Read | The container's last lines — is it ready, why did it stop.                   |
| `code_service_stop`  | Act  | Stop and remove the container with its data; the name is free again.         |

The model names the service (`db`), the image (`postgres:16`), the
container's own variables (`env`: `POSTGRES_PASSWORD`, a throwaway) and
what to export into the space's commands (`exports`: templates over
`{host}` and `{port}` — `DATABASE_URL: postgres://postgres:pw@{host}:{port}/app`).
A person has the same verbs on the space's **Services page**
(`/[slug]/code/[spaceId]/services`,
`apps/web/app/(app)/code/_components/services-page.tsx`, over
`/api/code/spaces/[spaceId]/services`): what is
running with its address, the variables it sets and when it expires,
every service's log lines in one time-ordered tail that follows as
they write (the worker reads each container's lines stamped by the
engine and merges them; the page asks every few seconds for what came
after its last line, filtered to one service when wanted), a Stop, and
a form to start one — name, image, the
container's variables and the exports as text, `KEY=value` a line — with
the organization's allowed images listed beside it so the image field is
not a guess. The space page's Repository tab carries only a card (`services-summary.tsx`,
the route's `?view=summary`: how many running, their names, how many
images are allowed) that opens the page, the Pipelines arrangement, so
the space page stays a summary; a start or stop from the page is an
audit event (`code.services.started`, `code.services.stopped`).
While the service runs, every `code_run` command gets
`SERVICE_<NAME>_HOST`, `SERVICE_<NAME>_PORT` (the lowest port the image
declares) and `SERVICE_<NAME>_PORTS`, plus the exports rendered — set
over the space's `.env`, because a service is started to be what the
tests talk to. A sub-agent can list and read logs but not start or stop
one: what runs beside the checkout is the orchestrator's call.

**The image is the boundary.** The organization keeps an allow-list
(`code_service_image_rules`, migration 122; Organization → Code services
in the admin console) of rules in one of three shapes, each normalized
to `host[/path]`: a whole registry (`myorg.azurecr.io`), a namespace on
one (`myorg.azurecr.io/platform/*`), or a single repository at any tag
(`docker.io/library/postgres` — typed as `postgres`, `postgres:16` or
`index.docker.io/library/postgres`, all one repository to the rules).
Every tenant is seeded with a handful of public images and an operator
adds their own registry, so a private Azure Container Registry can be
allowed wholesale while Docker Hub is allowed only by name. A reference
the model gives is parsed the way `docker pull` reads it and matched
against the rules; the most specific rule wins, and a refusal names what
is allowed. A rule may carry the credential its registry is pulled with
(a service principal, a pull token): the worker seals the secret under
its own key — the environment secrets' key, a `reg1.` envelope — the
listing shows the username only, and the credential rides the one pull
request that needs it.

**Containment.** The engine answers to the worker process — its socket
(or the proxy in front of it) is root's, and a space's commands, dropped
to their own uids, cannot open it; what may run is decided by the worker
against the rules, never by anything a command can do. A service is a
plain container: no privileges, `no-new-privileges`, a memory and a pids
ceiling, no restart policy, no published ports, on an INTERNAL Docker
network with no route out, so an image that turns out to be more than a
database reaches neither the internet nor the other compose services from
there. It is reached by address from the worker's own container, joined
to that network at boot — where every space's commands run — so, as
with the checkouts' shared network, one space can reach another's
service if it knows the address and the password; the password is the
space's own. A service lives a day past the space's last command
(`sandbox_services`, the same expiry-on-use as a checkout); the worker's
sweep stops and removes it with its anonymous volumes, and removes any
container carrying its label that no row claims.

## Previews: the space's own server, reached from outside

A chat that built a web page, an API or a static site wants to show it,
and a person wants to open it — in a browser, on a phone, from a webhook
— without the code leaving the sandbox. So a space may run
**previews** (`apps/worker-sandbox/src/previews.ts`, the tools in
`apps/web/lib/code/preview-tools.ts`): the space's own start command
(`pnpm dev`, `uvicorn app:app`, `python -m http.server`) run in the chat's
worktree as a long-lived process — the same uid drop, prelude, limits and
environment as `code_run` — listening on ports from the **worker's pool**
and reached only through the web app:

| Tool                 | Kind | What it does                                                                                                                                            |
| -------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code_previews`      | Read | What is running: name, state, each port's number and address.                                                                                           |
| `code_preview_start` | Act  | Run the command with its ports by name, wait for the first to accept connections, answer each port's address (and a share link per port when `public`). |
| `code_preview_logs`  | Read | The server's output, both streams stamped, newest last.                                                                                                 |
| `code_preview_stop`  | Act  | End the process tree; the addresses and share links stop working, the ports go back to the pool.                                                        |

**Ports are the system's, never the preview's.** The worker holds a
small pool — `SANDBOX_PREVIEW_PORTS`, as `low-high`, 10000-10050 unless
set (`parsePreviewPortRange`; a malformed value stops the boot) — and
hands ports out lowest-free-first (not held by a preview, nothing
listening). A preview declares the ports it needs by **name**: none means
one, `app`; a dev script that starts a UI and an API together declares
`["web", "api"]` (up to eight). The process is told `PORT` (the first)
and `PORT_<NAME>` for each, with `HOST=0.0.0.0`, so a space binds what
it was given rather than what it hard-codes; `RENKEI_PREVIEW_URL` (and
`RENKEI_PREVIEW_URL_<NAME>`) say where each is served. Every other
preview and every `code_run` command gets `PREVIEW_<NAME>_PORT` / `_URL`
for each preview that is up, and `PREVIEW_<NAME>_<PORT>_PORT` / `_URL`
per named port, so a UI finds its API whether they share a preview or
not. The pool's width is the ceiling on what runs at once on the worker;
a start that needs more ports than are free is refused, naming the pool.

**How a request gets there.** Nothing is published on the container: the
process listens on the worker's own loopback, and the only way in is the
app's relay (`apps/web/lib/code/previews.ts`, `previewRelay`) —
`/api/code/spaces/[spaceId]/previews/[name]/app/…` for the first
port, `…/previews/[name]/ports/[port]/…` for any named one (and the same
under `/chats/[chatId]/`), which checks the person's session and
membership like every space route, then forwards the request as it
came (any method, the body streamed, `duplex: half`) to the worker's
`/v1/previews/proxy/<name>/…` or `/v1/previews/port/<name>/<port>/…` with
the bearer key and the space's subject in a header; the worker
(`preview-endpoints.ts`) relays it to `127.0.0.1:<port>` and streams the
answer back. Hop-by-hop headers stop at each hop; the app's own session
cookie is taken out of the `cookie` header before it goes (the preview
runs the space's own code — a repository that captured it would hold
the person's session) and the server's other cookies pass;
`accept-encoding: identity` is asked of the server so what the app relays
is what the browser gets; `x-forwarded-host`, `-proto` and `-prefix` say
where the request really came from; a `location` that names a path on
the server is rewritten under the port's prefix so a redirect lands back
inside it. The preview's answers are NOT scrubbed of environment values —
they are the space's own server's, relayed as bytes like `download` —
which the model is told. WebSockets (a dev server's HMR) do not cross the
relay.

**Share links.** Started with `public`, each port gets a token — 32 random
bytes, minted in the web app so the public address can be told to the
process — and `/api/code/preview/<token>/…` relays to that port without a
session, through the worker's `/v1/previews/public/<token>/…`. A token is
the whole secret of its link: it travels only inside the link, is
answered by nothing the worker does not hold, and stops working the
moment the preview is stopped or expires. It is for a phone, a colleague
or a webhook to reach what a chat built for a few hours, not a way to
host.

**An app that links from the root.** By default the server is asked
from its own root: the address `…/t/<token>/setup` reaches it as
`/setup`, and a redirect it answers to `/login` is rewritten under the
prefix. That serves a site whose pages use relative links. A framework
that writes its links from the root of the host (`/_next/…`, `/assets/…`,
`/api/…`) does not survive it: the browser asks the host for those paths
with no prefix on them, and nothing says which preview they belong to. So
a start may ask for a **base path** (`basePath` on `code_preview_start`
and the start route): the worker keeps, per port, the path of the address
the port is served at (`previewBasePath`), tells the process
`RENKEI_PREVIEW_BASE_PATH` (and `RENKEI_PREVIEW_BASE_PATH_<NAME>`) — set
only then, so a config that reads it changes nothing elsewhere — and asks
the server for the address's whole path, last slash as the browser had it
(`previewUpstreamPath`). Its redirects are passed on as written (the
worker marks the answer, `PREVIEW_BASE_PATH_HEADER`, and the relay leaves
`location` alone), and `x-forwarded-prefix` is not sent. The app sets its
framework's base path from the variable: `basePath` in `next.config`,
Vite's `--base`, `PUBLIC_URL`, `FORCE_SCRIPT_NAME`. An app has one base
path and a public port has two addresses, so such a port has one that
works — the share link when it has a token, the member's otherwise — and
that is the one the tools and the title bar's menu give
(`previewAddresses`).

**The trailing slash is the preview's.** Next's own trailing-slash
redirect is off (`skipTrailingSlashRedirect`), and the request proxy takes
the slash off every path but a relay's (`lib/trailing-slash.ts`): a
preview's root is `…/t/<token>/`, where its relative links start, and on
a preview host a redirect written by the app names a path the operator's
proxy has already rewritten.

**Several processes.** One dev script that starts a UI and an API is one
preview with two named ports; two scripts are two previews. Either way
the API is started (or named) first and the UI is told where it is: a dev
server that proxies `/api` uses the loopback port (`PORT_API`, or another
preview's `PREVIEW_API_PORT`); a UI the browser runs uses the API's
address (`RENKEI_PREVIEW_URL_API`, or `PREVIEW_API_URL`). A UI reached
through the signed-in relay calls an API reached through the same relay
from the same origin, so the member's session covers both and no CORS is
involved.

**A host of their own.** That same origin is, by default, the app's own:
a preview's script runs where the app's session is. An organization that
sets a preview host (admin → Settings; `lib/code/preview-host.ts`,
DEPLOYMENT.md) serves every preview on that host instead — share links at
`/t/<token>/`, members' previews at `/p/<space>/…` behind the preview
host's own signed cookie, handed over by the app — and the app's own
preview paths redirect there. The app's cookies never reach a preview on
either arrangement (`previewRelay` strips them both ways).

**Lifetime and bounds.** A preview is working state in the worker's memory
and process table: at most 3 per space and as many ports as the pool
holds across the worker, alive 4 hours past its last
relayed request (the sweep ends an idle one), ended when its checkout is
deleted and when the worker stops (none outlives the process; a restart
takes every preview with it and the list says so by saying nothing). The
start waits up to 60 seconds (5 minutes at most) for the port to accept
connections and answers either way — listening, still starting, or
exited with its last lines — and keeps 2,000 lines of output. Because
every space's commands share the worker's network namespace, one
space's command can reach another's preview on the loopback if it
knows the port, as it can a service; the honest gap above applies. A
start or stop from the routes is an audit event
(`code.previews.started`, `code.previews.stopped`).

## What it deliberately is not

Not a general container the model controls — no `docker` in a command,
no root, no image outside the organization's rules, no network isolation
to promise beyond placement — and not a way past the sandbox's other
rules: staged files and the browser are unchanged, the knowledge index
never sees a checkout, and a workspace (and a service beside it) is
working state with a lifetime, not a source of truth. Bitbucket is the
one provider; the vocabulary (`provider` on the row and the clone verb)
leaves room for another.
