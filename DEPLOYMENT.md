# Deployment Guide

This guide covers deploying the Jira MCP Gateway to production.

## Prerequisites

- Node.js 24+ (recommended: 24.x)
- PostgreSQL 12+
- Atlassian OAuth app (for authentication)
- OIDC provider (Atlassian, Auth0, Okta, etc.)
- TLS certificate (HTTPS required for OAuth)

## Environment Setup

Create a `.env.local` file with production values:

```bash
# First-run setup only (see "First-run setup" below): gates the first save of
# the identity provider while no operator can exist yet. At least 16
# characters; remove it once the provider is configured.
SETUP_SECRET=<openssl rand -base64 32>

# Encryption
# Generate each with: openssl rand -base64 32
TOKEN_ENCRYPTION_KEY=<32-byte-base64-key>
# To rotate, set the plural form instead — the NEW key first, the old one
# behind it — and follow "Rotating TOKEN_ENCRYPTION_KEY" below. The same
# plural form exists for LOG_ENCRYPTION_KEYS, CONTENT_ENCRYPTION_KEYS and
# SANDBOX_ENV_SECRETS_KEYS. With one key and no rotation under way the
# singular is all that is needed.
# TOKEN_ENCRYPTION_KEYS=<new-key>,<old-key>
# MIGRATION ONLY (docs/delegate-key-design.md, "Phases 2–5 as built"): the
# master that pre-enrollment (managed) keys were derived from. People hold
# their own keys now; the delegate reads this variable in exactly one
# place, the enrollment that moves a person's existing rows off their old
# key on their first sign-in. Set it on the DELEGATE service only, keep it
# while `keys/census` reports people who have not enrolled, and remove it
# once that count is zero. Builds with user keys from before the delegate
# also needed, once, before serving traffic:
#   pnpm --filter @renkei/user-keys rekey-chats --all
# with this variable (and TOKEN_ENCRYPTION_KEY) in the environment.
# USER_KEY_ENCRYPTION_KEY=<32-byte-base64-key>
# The secret the delegate's instance keypair is derived from
# (docs/delegate-key-design.md, "The delegate"). With it, a restart — every
# deploy — and every replica are the same instance, so the delegations
# people's browsers sealed stay open and their agents keep running while
# they are away. Without it the keypair lives in memory only, and every
# restart pauses the agents of everyone who does not open the app again.
# Rotating it is a restart of the old kind: every delegation lapses once.
# Delegate service only; the compose default is refused in production.
DELEGATE_INSTANCE_KEY=<32-byte-base64-key>
# Every process but the delegate reaches it at DELEGATE_WORKER_URL
# (docker-compose.yaml wires the service name on each one), for keys,
# provider tokens and the connector workers — each caller with ITS OWN
# bearer key, so the delegate authorizes by which key matched
# (docs/delegate-key-design.md, "Callers"), a key that leaks from one
# container names which one, and it is rotated alone. All four are
# required by the compose file; generate each with
# `openssl rand -base64 32`. The delegate takes them as
# DELEGATE_WORKER_API_KEYS=web=…,worker=…,agents=…,sandbox=… (compose
# builds that map from these) and each process presents its own as
# DELEGATE_WORKER_API_KEY. Never hand the delegate a plain comma-separated
# list of all four: a key named by the legacy single variable counts as
# the web caller. The compose file's development default is refused by
# every process in production. Outside compose, set DELEGATE_WORKER_URL
# and the caller's key as DELEGATE_WORKER_API_KEY on each process yourself.
DELEGATE_KEY_WEB=<32-byte-base64-key>
DELEGATE_KEY_WORKER=<32-byte-base64-key>
DELEGATE_KEY_AGENTS=<32-byte-base64-key>
DELEGATE_KEY_SANDBOX=<32-byte-base64-key>
# docker-compose.yaml hands each service only the variables it reads (there is
# no `env_file: .env`): the sandbox worker gets its own delegate key,
# SANDBOX_WORKER_API_KEY and SANDBOX_ENV_SECRETS_KEY, but not
# TOKEN_ENCRYPTION_KEY or CONTENT_ENCRYPTION_KEY, so set SANDBOX_ENV_SECRETS_KEY
# (`openssl rand -base64 32`) — workspace and browser secrets are sealed under
# it and the worker's fallback to TOKEN_ENCRYPTION_KEY has nothing to read.
# `node scripts/check-compose-secrets.mjs` fails if a key lands on a service
# that should not carry it.
# A code workspace's git goes through the delegate's /git/<ticket>/… proxy
# (no bearer key; the short-lived ticket is the credential). The web app
# builds that proxy URL from DELEGATE_WORKER_URL; set this only when the
# sandbox worker reaches the delegate at a different address.
# DELEGATE_GIT_URL=http://renkei-worker-delegate:8096

# Database
# docker-compose.yaml builds DATABASE_URL itself from these three — the
# bundled postgres container is created with the same values, so there is
# exactly one place to set the password and no default to forget to change
# (`docker compose up` refuses to start while POSTGRES_PASSWORD is unset).
# Hex rather than base64 so the password needs no URL-escaping in the URL.
POSTGRES_PASSWORD=<openssl rand -hex 32>
# POSTGRES_USER=renkei
# POSTGRES_DB=renkei
# Query string appended to the compose-built URL. The bundled postgres is
# reached over the private compose network only and speaks no TLS, so leave
# it empty there. Against a managed Postgres (drop the postgres service and
# set DATABASE_URL below instead) always require a verified TLS session:
# DATABASE_URL_PARAMS=?sslmode=verify-full
# OPTIONAL least-privilege roles (see "Database roles" below). Unset, every
# service connects as POSTGRES_USER, as it always has. Set each user together
# with its password (hex again), run `migrate`, then restart the services:
# RENKEI_RUNTIME_DB_USER=renkei_app
# RENKEI_RUNTIME_DB_PASSWORD=<openssl rand -hex 32>
# RENKEI_SANDBOX_DB_USER=renkei_sandbox
# RENKEI_SANDBOX_DB_PASSWORD=<openssl rand -hex 32>
#
# Outside compose (systemd, a PaaS), set the URL directly:
DATABASE_URL=postgresql://user:password@postgres.example.com:5432/jira_mcp_db?sslmode=verify-full

# Server
PUBLIC_BASE_URL=https://yourdomain.com
NODE_ENV=production
```

### Generating Encryption Key

```bash
openssl rand -base64 32
# Output: zAq/TjlJxVVBkYO9H/NNfaJtfxhuQIXG69BfIWWX9ao=
```

## Database Setup

### Create PostgreSQL Database

```bash
createdb jira_mcp_db
createuser jira_mcp --createdb --pwprompt
psql jira_mcp_db -c "ALTER USER jira_mcp WITH PASSWORD '<secure-password>';"
```

### Run Migrations

Migrations are Kysely migrations under `lib/migrations`, applied in order and
recorded in the `kysely_migration` table. Never create these tables by hand:
the schema has changed several times — columns renamed, values re-encoded — and
a hand-built schema is not recorded in the ledger, so the migrations that would
bring it forward either re-run against tables that already exist or are skipped
on a table that is missing a column the code expects.

From a checkout:

```bash
pnpm tsx scripts/migrate.ts
```

From the published images, on a target machine:

```bash
docker compose -f docker-compose.yaml run --rm migrate
```

Run this **before** starting the gateway on every upgrade. The migrate service is
deliberately kept out of `docker compose up`, so starting the app never applies
migrations as a side effect — which means nothing applies them for you.

The app reports the mismatch rather than assuming it away. On startup it logs
every pending migration at error level, and `GET /api/health` answers 503 with
their names while any are outstanding:

```json
{
  "status": "degraded",
  "reason": "database schema is behind this build",
  "pendingMigrations": ["012-hash-client-secrets"],
  "action": "docker compose -f docker-compose.yaml run --rm migrate"
}
```

That is worth gating a deploy on. Skipping the step otherwise surfaces much
later and much further from the cause — a build expecting
`oauth_clients.client_secret_hash` against a database that still has
`client_secret` fails every MCP client registration with a 500, and the reason
appears only as a Postgres `42703 undefined_column` in the container log.

### Database roles

**Default: one role.** `POSTGRES_USER` creates the schema, owns every table
and is what every service connects as. The audit trails (`audit_events`,
`phi_access_events`, `delegate_access_events`) are append-only by trigger,
but in PostgreSQL a table's owner may `ALTER TABLE … DISABLE TRIGGER` or
`DROP TRIGGER` without being a superuser. On the single-role layout the
triggers therefore stop the application's own code paths (a bug, an
injection), **not** anyone who holds the connection string, and every
service container holds it.

**Optional: separate roles.** The `migrate` step can also create and keep
current two roles that own nothing, so the trails cannot be rewritten with
the services' own credential:

| Role (variable)                              | Used by                        | May do                                                                                                                                                                                                                                                                                |
| -------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| owner (`POSTGRES_USER`)                      | `migrate` only                 | everything; creates the schema and the two roles                                                                                                                                                                                                                                      |
| runtime (`RENKEI_RUNTIME_DB_USER`)           | every service except `migrate` | `SELECT`/`INSERT`/`UPDATE`/`DELETE` on every table, `USAGE` on sequences, **`INSERT` + `SELECT` only** on `audit_events`, `phi_access_events`, `delegate_access_events`, `platform_audit_log`; `SELECT` only on `kysely_migration`; the same rights on tables later migrations create |
| sandbox (`RENKEI_SANDBOX_DB_USER`, optional) | `worker-sandbox` only          | DML on the `sandbox_*` tables and `code_service_image_rules`, `SELECT` on `settings` and `sandbox_size_requests`, `INSERT` + `SELECT` on the log tables; nothing else                                                                                                                 |

To switch (nothing changes until you do; the variables are optional and
compose falls back to the owner when they are unset):

1. In `.env`, set `RENKEI_RUNTIME_DB_USER` and `RENKEI_RUNTIME_DB_PASSWORD`
   (and, to confine the sandbox worker, `RENKEI_SANDBOX_DB_USER` and
   `RENKEI_SANDBOX_DB_PASSWORD`). Names are lowercase letters, digits and
   underscores and must differ from `POSTGRES_USER` and from each other;
   use hex passwords (`openssl rand -hex 32`) so the URL needs no escaping.
   Set each user and its password together; `migrate` refuses a half-set pair.
2. Run `docker compose -f docker-compose.yaml run --rm migrate`. As the
   owner it applies pending migrations, then creates or updates the roles
   and re-asserts every grant in one transaction (it prints
   `[Roles] ensured: …`). It is safe to run again and does so on every
   upgrade, which is how a table added by a later migration is covered. A
   migration that fails, or role setup that fails, now makes the command
   exit non-zero.
3. Restart the services (`docker compose -f docker-compose.yaml up -d`).
   They now connect as the runtime role (the sandbox worker as the sandbox
   role); only `migrate` and `postgres` still hold `POSTGRES_PASSWORD`.
   `node scripts/check-compose-secrets.mjs` asserts this wiring.

To go back, unset the four variables and restart: the services return to
the owner. The roles stay in the database until you `DROP OWNED BY` and
`DROP ROLE` them.

What this does and does not give you:

- The runtime role cannot disable or drop a trigger, `UPDATE`, `DELETE` or
  `TRUNCATE` a trail, create tables, or touch the migration ledger. A
  compromised service container cannot rewrite the PHI access trail or the
  audit log. The trigger on `audit_events` (migration 177) is the second
  line and also covers a deployment that keeps the single role.
- **The owner can still do all of it**, and `POSTGRES_PASSWORD` stays in
  `.env`, in the `postgres` container and in the `migrate` container.
  Keep `.env` readable by the operator only; run `migrate` only when
  migrating. Anyone with the owner credential, or superuser on the
  database, is outside this protection.
- The role passwords are stored as SCRAM verifiers (the plaintext never
  appears in a statement or the server log). Role creation needs a role
  with `CREATEROLE` (the bundled postgres's `POSTGRES_USER` is a
  superuser; a `CREATEROLE` owner also worked in testing). Against a
  managed Postgres where the owner cannot create roles this automation
  does not apply: create the roles yourself with the privileges the table
  lists and give each service its own `DATABASE_URL` outside compose's
  variables.
- The grants were exercised by hand against PostgreSQL 16 with pgvector
  (every migration, then the privilege matrix as each role, with both a
  superuser and a `CREATEROLE` owner). They are
  not covered by an automated test: the role SQL needs a real server and a
  role allowed to create roles, so only the statement builders are unit
  tested (`packages/db/src/roles.test.ts`).
- Retention of the trails is a deliberate act of the owner: as the owner,
  disable the trigger, prune, enable it again, and archive the rows first.
  Nothing in the application deletes or updates a trail row.
- A table a future migration guards with an append-only trigger must be
  added to `APPEND_ONLY_TABLES` in `packages/db/src/roles.ts` (a test fails
  until it is), and a table the sandbox worker starts to use to
  `SANDBOX_TABLE_GRANTS` there.

## Building for Production

```bash
# Install dependencies
pnpm install

# Build the application
npm run build

# Verify build
ls -la .next/
```

## Published Images

Every push to `main` that passes CI (lint, typecheck, tests) also builds
and publishes the ten images `docker-compose.yaml` pulls — `renkei`,
`renkei-migrate`, `renkei-worker`, `renkei-fileshares`, `renkei-onbase`,
`renkei-mirth`, `renkei-admanager`, `renkei-delegate`, `renkei-sandbox`,
`renkei-orchestrator` —
to Docker Hub from the `docker` job in `.github/workflows/ci.yml`. Each
image is pushed under three tags: `latest`, the version in
`apps/web/package.json` (the version every app in the workspace shares,
and the same one `scripts/docker-build.sh` stamps), and the full commit
SHA, so a deployment can pin exactly the build it tested
(`image: scotteremiaroden/renkei:<sha>`) rather than whatever `latest`
has become. `docker-compose.yaml` pulls `latest`, and `docker compose up` does not
re-pull an image it already has: run `docker compose pull` to move to a new
build, and pin the SHA tag when a deployment must not move on its own.
Bump the version when a release should keep its own tag;
until then a new push to `main` overwrites `latest` and the version tag.
Images are built for `linux/amd64`, with the short commit baked in as
`GIT_COMMIT` so log rows name the exact build and the version as
`APP_VERSION` so the web app can show it. Pull requests never publish.

Every image is also built, smoke-started and scanned by Trivy on every pull
request, and again before the push from `main`. There is no
scheduled rebuild: the distribution refresh happens on a build, so on a quiet
week images age until the next merge to `main`. The smoke start
(`scripts/smoke-image.sh`) boots each image against a throwaway Postgres at
that build's schema and waits for its health endpoint (the queue worker's
boot line; the migrate image's clean exit), so an image that cannot start —
a file the runtime stage forgot to copy, say — fails the PR rather than the
first production pull. The scan: a fixable `HIGH` or `CRITICAL` in the OS
packages, in `node_modules`, or in the sandbox's toolchains and language
servers fails that image's job and nothing of it is pushed (the scan skips
vulnerabilities with no fix yet, and it does **not** see the Node runtime
itself: Node is installed from the base image's tarball, not as a
distribution package, so a Node security release reaches you only through a
new base digest, which the weekly `weekly-security` workflow checks for) (the dated baseline is `.trivyignore`; `pnpm audit` is gated
separately, with `auditConfig.ignoreGhsas` in `pnpm-workspace.yaml` empty by
design, and does not cover the sandbox image's pip, CRAN, npm-global or Go
inputs). The
images ship no package manager: npm and pnpm are build-time tools removed
from every final stage, and each process is started with `node` from its
app's directory (the sandbox keeps pnpm on the PATH for a code workspace's
own commands, and no npm). Each
pushed image carries a SLSA provenance attestation (`mode=max`: the
workflow, commit and build arguments that produced it) and an SBOM,
attached to its manifest; read them with
`docker buildx imagetools inspect scotteremiaroden/renkei:<tag> --format '{{ json .Provenance }}'`
(or `.SBOM`). The base images in `docker/Dockerfile` and the third-party
images both compose files pull are pinned by digest as well as tag, and
the sandbox image's toolchain downloads (Go, rustup, the Temurin JDK,
jdtls) are exact versions checked against their vendors' published
checksums; Dependabot proposes the next digest or version.

The job needs two repository secrets (Settings → Secrets and variables →
Actions): `DOCKERHUB_USERNAME`, the Docker Hub account to log in as, and
`DOCKERHUB_TOKEN`, an access token for it with read/write scope. Images go
under that username unless the repository variable `DOCKERHUB_NAMESPACE`
names a different namespace (an organization's, say). Without the secrets
the job fails at its first step and nothing is pushed; the checks job is
unaffected.

`scripts/docker-build.sh` / `docker-push.sh` remain the way to build from a
checkout — for another registry, another platform, or a version the
workflow has not published.

## Worker Processes and Queues

The queue consumer ships as **three processes off the same `renkei-worker`
image**, one per queue (RENKEI.md Decision #20; queues live behind
`@renkei/queue`, whose Postgres adapter carries them today and could be
swapped for RabbitMQ/Kafka without touching producers or consumers):

- `worker` — consumes the `events` queue: WebEx replies, webhook
  orchestration, Graph/Zoom fetches, periodic sweeps. Entrypoint:
  `node node_modules/tsx/dist/cli.mjs src/index.ts` in `apps/worker` (the
  images carry no package manager; every process is started with `node`
  from its app's directory).
- `embeddings-worker` — consumes the `embedding_jobs` queue: every
  ingest-time call to the org-configured embeddings endpoint (chunk
  ingestion, index deletes and purges, related-items back-fill).
  Entrypoint: `node node_modules/tsx/dist/cli.mjs src/embeddings-worker.ts`
  in `apps/worker`.
- `worker-batch-jobs` — consumes the `batch_job_messages` queue: one
  message per unit of work in a batch job (document-ocr-pipeline's OCR
  calls today; a future batch kind is a new handler, not a new queue). Item
  work is slow, external, per-item network I/O, the same reasoning that
  moved embedding work off the interactive queue — so it never sits in
  front of a webhook reply either. Reads source documents from a file
  share through the delegate (`DELEGATE_WORKER_URL`, the worker key; the
  person's own share credential is attached there) and stages OCR results
  on `worker-sandbox` directly (`SANDBOX_WORKER_URL` and its bearer key,
  same as the web app uses). `worker-agents` takes the same two
  variables to give bots `execute_tools` (a program over a bot's read
  tools, run on the sandbox): the development compose file sets them;
  `docker-compose.yaml` does not, so in production bots are not offered
  it until the agents worker is given the variables and a route to the
  sandbox worker (the `renkei-sandbox` network, as `worker-batch-jobs`
  has). Left unset, nothing else changes. Entrypoint:
  `node node_modules/tsx/dist/cli.mjs src/batch-jobs-worker.ts` in
  `apps/worker`.
- `worker-fileshares` — not a queue consumer but an internal HTTP service,
  and not on the shared worker image: it ships as its **own image**
  (`renkei-fileshares`, the `fileshares` target in `docker/Dockerfile`,
  opt-in prompts in `scripts/docker-build.sh` / `docker-push.sh`). It is
  the only process that opens SMB/SFTP sessions or decrypts file-share
  credentials, so its container carries exactly the protocol stack and
  none of the queue workers' dependencies — and it rolls out without
  restarting them. The delegate reaches it at `FILESHARES_WORKER_URL`
  (compose wires `http://renkei-worker-fileshares:8090`) presenting the
  shared bearer key `FILESHARES_WORKER_API_KEY` — set the key in `.env`
  (`openssl rand -base64 32` makes a good key; the worker also honors
  `FILESHARES_WORKER_PORT`, default 8090). Without them the file-share
  connector answers "service not configured" everywhere — closed, never
  open. Entrypoint: `node node_modules/tsx/dist/cli.mjs src/index.ts` in
  `apps/worker-fileshares`.
- `worker-onbase` — the same shape for Hyland OnBase: an internal HTTP
  service on its **own image** (`renkei-onbase`, the `onbase` target in
  `docker/Dockerfile`, opt-in prompts in the build/push scripts). It is
  the only process that dials a customer's on-prem OnBase API Server or
  Hyland IdP — hosts the web app's SSRF guard refuses by design — doing
  OIDC discovery, the PKCE token exchange, refresh, and all Document API
  calls. The delegate reaches it at `ONBASE_WORKER_URL` (compose wires
  `http://renkei-worker-onbase:8091`) presenting the shared bearer key
  `ONBASE_WORKER_API_KEY` — set the key in `.env` (the worker also honors
  `ONBASE_WORKER_PORT`, default 8091). Without them the OnBase connector
  answers "worker not configured" everywhere — closed, never open.
  Entrypoint: `node node_modules/tsx/dist/cli.mjs src/index.ts` in
  `apps/worker-onbase`.
- `worker-delegate` — the one process that holds a key
  (docs/delegate-key-design.md). It derives nothing: at boot it generates
  an X25519 keypair and registers itself in `delegate_instances`; a
  signed-in browser seals its person's user key (and automation key) to
  that public key, and the delegate opens those delegations to act. Run
  several and the browser seals to each. It answers a chat's or space's
  data key to the request that needs it,
  opens and seals a person's own values, holds every OAuth provider token
  (the `api` proxy attaches it; `oauth/exchange` trades a code for one
  without the app ever seeing it), and forwards Mirth, ADManager Plus,
  file-share and OnBase operations to their workers with the person's
  credential attached. A code workspace's git (clone, pull, push) runs
  through its smart-HTTP proxy at `/git/<ticket>/<host>/…`: the app asks
  for a fifteen-minute ticket (`grant/git-ticket`), the sandbox worker's
  git dials the delegate with it, and the delegate attaches the person's
  GitHub or Bitbucket token on the way out, so the sandbox never holds a
  token. The sandbox must be able to reach the delegate; when it does so
  at an address other than `DELEGATE_WORKER_URL`, set `DELEGATE_GIT_URL`
  on the app. The app and every other worker reach it at
  `DELEGATE_WORKER_URL` (listen port `DELEGATE_WORKER_PORT`, default
  8096), each presenting its own bearer key: `DELEGATE_KEY_WEB` (the web
  app), `DELEGATE_KEY_WORKER` (`worker`, `embeddings-worker`,
  `worker-batch-jobs` — one image, one identity), `DELEGATE_KEY_AGENTS`
  and `DELEGATE_KEY_SANDBOX`, all four in `.env` (`openssl rand -base64 32`
  each). `docker-compose.yaml` hands each service its key as
  `DELEGATE_WORKER_API_KEY` and the delegate the map
  `DELEGATE_WORKER_API_KEYS=web=…,worker=…,agents=…,sandbox=…` (plus the
  same four as a plain list in `DELEGATE_WORKER_API_KEY`, which an image
  from before the map reads). A production process started without
  `DELEGATE_WORKER_URL` logs an error at boot saying so (it would
  otherwise only fail each operation with `DELEGATE_UNCONFIGURED`). The
  delegate also needs `TOKEN_ENCRYPTION_KEY` (the OAuth client secrets in
  connector config), `DATABASE_URL`, and the `*_WORKER_URL` /
  `*_WORKER_API_KEY` pairs of the connector workers below, which the app
  no longer holds (compose sets the URLs on the delegate; the keys come
  from `.env`); and, only while people who have not enrolled remain,
  `USER_KEY_ENCRYPTION_KEY` (above). Without it, no chat opens and no
  connector acts: fail closed, never open. A restart is a new instance:
  browsers seal again on their next page load, and runs in flight resume
  then. Entrypoint: `node node_modules/tsx/dist/cli.mjs src/index.ts` in
  `apps/worker-delegate`; image
  target `delegate`.
- `worker-admanager` — the same shape for ManageEngine ADManager Plus: an
  internal HTTP service on its **own image** (`renkei-admanager`, the
  `admanager` target in `docker/Dockerfile`). It is the only process that
  dials an organization's ADManager Plus servers or decrypts a person's
  stored authtoken. The delegate reaches it at `ADMANAGER_WORKER_URL`
  (compose wires `http://renkei-worker-admanager:8095`) presenting the
  shared bearer key `ADMANAGER_WORKER_API_KEY` — set it in `.env`
  (`openssl rand -base64 32`; the worker also honors
  `ADMANAGER_WORKER_PORT`, default 8095). Without it the ADManager
  connector answers "service not configured" everywhere — closed, never
  open. Entrypoint: `node node_modules/tsx/dist/cli.mjs src/index.ts` in
  `apps/worker-admanager`.
- `worker-mirth` — the same shape for Mirth Connect (NextGen Connect
  4.5.2): an internal HTTP service on its **own image** (`renkei-mirth`, the
  `mirth` target in `docker/Dockerfile`, opt-in prompts in the build/push
  scripts). It is the only process that dials an organization's Mirth
  servers — as many instances as an operator registers under Organization →
  Mirth Connect (dev, test, prod…), typically on private networks the web
  app's SSRF guard refuses by design — or decrypts a person's stored Mirth
  credential. It logs in as that person, keeps one session per (instance,
  person), and proxies every REST route. The delegate reaches it at
  `MIRTH_WORKER_URL` (compose wires `http://renkei-worker-mirth:8093`)
  presenting the shared bearer key `MIRTH_WORKER_API_KEY` — set the key in
  `.env` (`openssl rand -base64 32` makes a good key; the worker also honors
  `MIRTH_WORKER_PORT`, default 8093). Without them the Mirth connector
  answers "service not configured" everywhere — closed, never open.
  Entrypoint: `node node_modules/tsx/dist/cli.mjs src/index.ts` in
  `apps/worker-mirth`.
- `worker-sandbox` — the same shape again, for the agent scratch space: an
  internal HTTP service on its **own image** (`renkei-sandbox`, the
  `sandbox` target in `docker/Dockerfile`, opt-in prompts in the build/push
  scripts). It is the only process that writes staged file bytes to disk —
  the first place Renkei deliberately holds file bytes at rest outside a
  provider or a browser (`docs/sandbox-connector-design.md`) — so it gets
  its own named volume (`renkei-sandbox-data` / `sandbox_data`), mounted at
  `SANDBOX_DATA_DIR` (default `/data`) and nowhere else. The web app
  reaches it at `SANDBOX_WORKER_URL` (compose wires
  `http://renkei-worker-sandbox:8092`) presenting the shared bearer key
  `SANDBOX_WORKER_API_KEY` — set both in `.env` (`openssl rand -base64 32`
  makes a good key; the worker also honors `SANDBOX_WORKER_PORT`, default
  8092). **`SANDBOX_WORKER_API_KEY` is the whole boundary of this
  service.** The worker trusts the subject a caller names, so whoever
  holds the key can read, write and delete any person's scratch-space
  files and code workspaces and run commands in them. Treat it like a
  database password: it is held by the web app (and the batch worker) and
  the sandbox itself, and it must be rotated — new value in `.env`, then
  restart `renkei`, `worker-batch-jobs` and `worker-sandbox` — after any
  incident involving the web container, and with it the delegate keys.
  Without it the `sandbox_*` tools simply don't register — closed,
  never open, same as the other two. Staged files expire on a fixed TTL and
  a per-caller quota regardless of whether anything ever deletes them
  explicitly. **Which of the worker's features an organization gets is
  that organization's own setting** — admin → Settings → Sandbox: the
  browser, charts, code workspaces, code space services, Python scripts,
  and whether scripts may run on the worker's network — read per request
  by both the web app and the worker (migration 152 moved these out of
  the `SANDBOX_*_ENABLED` variables; see "Upgrading" below). What the
  worker _can_ do it finds once at boot and reports on `/health`
  (`capabilities`), and a feature is served only where both hold; the
  variables below name where things are, never whether a feature is on.
  The image bakes in a headless Chromium for the `sandbox_browser_*`
  tools (agents opening and interacting with web pages), launched lazily
  on an organization's first page. Chromium never gets direct network
  access: every connection goes through the worker's own egress proxy,
  which refuses private and internal addresses, so the browser cannot
  reach the other compose services. `SANDBOX_BROWSER_EXECUTABLE`
  optionally names a different Chromium binary. The same Chromium draws
  **charts** — Mermaid text from the model (a bar or line chart, a pie, a
  Gantt plan, a flowchart) rendered to a PNG, an SVG or a PDF behind
  `sandbox_render_chart` and the chat's `chat_write_chart` — in a page
  with no network at all; without a Mermaid bundle the worker reports
  charts as a capability it lacks, and `SANDBOX_MERMAID_BUNDLE` points at
  one
  elsewhere. Memory: a busy browser session runs 300–500MB (at most eight at
  once), so both compose files give this service a 1GB reservation, a
  `SANDBOX_WORKER_MEMORY` limit (default `4g` — raise it in `.env` for a
  deployment that drives many sessions), a 1GB `/dev/shm` (Docker's 64MB
  default is the usual cause of a "page crashed" on a heavy site), a
  negative OOM score so the kernel kills something else first, and a fixed
  1GB Node heap so the worker process itself never pushes the container
  over its limit. If sessions still vanish, the worker log says why:
  "browser process disconnected" is the browser dying, "unhandled
  rejection" / "uncaught exception" is the worker itself. Browser secrets
  (migration 090, the
  `sandbox_secrets` table) need no key of their own in `.env`: each is
  sealed under a passphrase the person holds. An unlocked secret's derived
  key is kept on `/data` for its window, sealed under
  `SANDBOX_ENV_SECRETS_KEY` (else `TOKEN_ENCRYPTION_KEY`) narrowed to its
  owner, so every replica can type it and a restart does not lock it;
  without either key it lives in this worker's memory and a restart locks
  every secret until its owner unlocks it again. **Code spaces** (`docs/sandbox-workspaces-design.md`):
  the organization's **Code workspaces** setting turns on the Code
  section and the `code_*` tools its chats get, letting people make a
  code space from one of their
  Bitbucket or GitHub repositories, paste its `.env`, and have the
  space's chats work in it: read, edit, run the space's own
  commands, commit, push.
  **Language servers for the code pane** (`docs/code-editor-design.md`
  § Language servers): the sandbox image also carries a language server
  per common language — TypeScript/JavaScript (typescript-language-server),
  Python (Pyright), Java (Eclipse JDT on a Temurin JDK 21), SQL, C/C++
  (clangd), Go (gopls, with a Go toolchain), Rust (rust-analyzer, with a
  Rust toolchain), R and shell (bash-language-server with shellcheck) —
  which the worker starts on demand inside a
  space's checkout, as the space's own uid, when someone opens a
  file of that language in the pane; the browser's Monaco is the client,
  relayed through the web app (`…/code/spaces/[id]/lsp`). Nothing to
  configure: the worker probes its PATH at boot and logs which servers
  it found, and a language whose server is missing gets syntax colouring
  alone. The toolchains are the bulk of the image (Rust and the JDK
  especially); `docker/Dockerfile` installs each in its own layer with
  pinned versions, so a deployment that wants a smaller sandbox can drop
  one and lose only that language. Each server is one more process in
  the sandbox container, sized by its language (tsserver and jdtls can
  each take a gigabyte on a large tree): raise `SANDBOX_WORKER_MEMORY`
  accordingly for a deployment with many code spaces open at once. A
  server idle for ten minutes — no editor listening, nothing sent — is
  shut down; at most six run per checkout and forty-eight per worker.
  Files opened in the pane whose language has no server are counted in
  the `code_language_gaps` table (extension, language, whether the
  registry has no server or the worker lacks it, opens, last path) —
  there is no UI; `SELECT * FROM code_language_gaps ORDER BY open_count
DESC` says which server to add next.
  Checkouts live on a second named volume
  (`renkei-sandbox-workspaces` / `sandbox_workspaces`) at
  `SANDBOX_WORKSPACES_DIR` (default `/workspaces`), a week since last use.
  That volume has to be mounted: without it the checkouts sit in the
  container's own filesystem and vanish when it is recreated, after which
  every command in a checkout the database still calls ready answers
  that the checkout is gone and the space has to be cloned again. That
  answer says which of two things it found: a worker with no files for
  the space at all (started without the volume, or a second instance
  behind the same address — there must be exactly one `worker-sandbox`,
  since checkouts live on its disk, not in the database) or the
  space's files minus this one checkout (removed). Every workspace the
  worker describes carries `worker`, its hostname, and the chat's clone
  step prints it, so a clone on one worker and a loss on another read as
  two different names; `docker ps --filter name=sandbox` and
  `docker inspect renkei-worker-sandbox --format '{{json .Mounts}}'` are
  the checks on the host.
  With the flag set the container's entrypoint keeps the worker **root**
  so every caller's commands can be dropped (setpriv) to that caller's own
  unprivileged uid — their checkout and home are theirs alone, the staged
  files and the worker's own environment are root's; without the flag the
  entrypoint drops to `worker` before starting, exactly as before. At
  boot, when root, the worker proves the drop works (setpriv present,
  `CAP_SETUID`/`CAP_SETGID`/`CAP_SETPCAP` held — Docker's defaults) and
  refuses to start otherwise, saying why. A
  command has the container's network (a space's install and tests
  need it), which is why `docker-compose.yaml` keeps this service off
  `renkei-internal` and on `renkei-sandbox` — a route out, plus the web
  app, the delegate's git proxy and the batch worker, which join that
  network to be reached or to call it — and every other worker on
  `renkei-internal` only. **The sandbox container does have a route to
  Postgres**, on purpose: the worker is a database client (staged files,
  workspaces, services, crawls, settings, its log), and Docker resolves
  `postgres` only across a shared network. So the file defines a third,
  internal network, `renkei-sandbox-db`, joined by `postgres` and
  `worker-sandbox` and nothing else; a workspace command, which runs with
  the container's network, can therefore open a connection to the
  database port. It cannot read the password (it is not in a command's
  environment), and with the sandbox role from "Database roles"
  (`RENKEI_SANDBOX_DB_USER`) a login would reach only the sandbox tables
  and the log table. Without that role the worker connects as the runtime
  role, or the owner, and the route is to the whole database: set the
  sandbox role if the sandbox runs code you do not trust.
  `scripts/check-compose-secrets.mjs` (run in CI) asserts the layout: the
  database network holds exactly those two services, and the sandbox
  network holds neither postgres nor any other worker. The same file drops every capability from this container
  but the seven the uid drop needs (`CHOWN`, `DAC_OVERRIDE`, `FOWNER`,
  `KILL`, `SETGID`, `SETUID`, `SETPCAP`), sets `no-new-privileges` (a
  setuid binary in a checkout cannot regain root; setpriv's drop is a
  loss of privilege and still works), and runs every stateless service
  with a read-only root filesystem and no capabilities at all. Keep that
  shape on any other platform. `SANDBOX_ENV_SECRETS_KEY` (`openssl rand -base64 32`)
  seals the `.env` a code space's commands run with
  (migration 101, `sandbox_env_secrets`); it falls back to
  `TOKEN_ENCRYPTION_KEY`, and a dedicated key is the recommendation so the
  web app never holds one that opens them. **Stateful**, unlike the queue
  workers: its checkouts, staged bytes, browser sessions and unlocked keys
  are on its own disk and in its own memory, with only the rows in the
  database. Replicas on one host share those disks and work; replicas
  on separate disks do not — see "More than one sandbox replica" below.
  Entrypoint: `node node_modules/tsx/dist/cli.mjs src/index.ts` in
  `apps/worker-sandbox`. The image's
  entrypoint keeps the process root so every caller's command can be
  dropped to that caller's own uid, whichever organization turns
  workspaces or scripts on later; `SANDBOX_RUN_AS_WORKER=true` in `.env`
  starts it as the unprivileged `worker` account instead, for a deployment
  where no organization will ever have either (commands then run
  unisolated by uid, and the worker's log says so).

**Code space previews** (`docs/sandbox-workspaces-design.md`,
"Previews"): with workspaces on, a space's chat can run the space's
own server in its checkout and the web app relays it to a browser — a
signed-in member's address under the space's routes, or a share link
by token. The server listens on ports from the sandbox worker's own
pool, `SANDBOX_PREVIEW_PORTS` as `low-high` (`10000-10050` unless set,
in `.env`; a malformed value stops the worker's boot). The pool is a
system limit: a preview declares the ports it needs by name and is told
their numbers (`PORT`, `PORT_<NAME>`), and the pool's width is how many
preview ports the worker runs at once. Nothing is published on the
container; the web app reaches the ports through the worker's bearer-
keyed proxy.

**Code space services** (`docs/sandbox-workspaces-design.md`,
"Services"): with workspaces on, the organization's **Code space
services** setting (the `code_service_*` tools a space's chats get, and
the Organization → Code services page) lets a space's chat start a
container beside its checkout (Postgres, Redis, a broker) for the
space's tests, from the images the organization allows. The worker
needs a Docker engine for that — one that does not answer at boot makes
services a capability the worker reports it lacks — and it should get
one only through a socket proxy: `docker-compose.yml` (dev)
carries a `docker-socket-proxy` service (tecnativa/docker-socket-proxy
with `CONTAINERS`, `IMAGES`, `NETWORKS` and `POST` allowed and nothing
else — no exec, no volumes, no daemon configuration) behind the
`services` profile, with the host's socket mounted read-only into the
proxy and `SANDBOX_DOCKER_HOST=tcp://renkei-docker-proxy:2375` on the
worker; start the stack with `docker compose --profile services up`.
Copy that arrangement into a deployment that wants services — never
mount `/var/run/docker.sock` into `worker-sandbox` itself, since the raw
socket is the engine and so the host. The proxy is root's to reach
inside the sandbox container: a space's own commands run as other uids
(above) and cannot speak to it; what may run is decided by this worker
against the organization's rules, never by a command. The worker refuses to start with the flag
set and no engine answering, saying so. Services are created on an
internal Docker network (`SANDBOX_SERVICES_NETWORK`, default
`renkei-sandbox-services`; no route out of it), which this container
joins at boot so a space's commands reach a service by address —
`SANDBOX_CONTAINER_ID` names this container for that join (compose sets
it to `renkei-worker-sandbox`; the hostname works when compose is left
to set it). Each service is a plain container: no privileges,
`no-new-privileges`, a memory ceiling and a process ceiling (the
organization's "Service memory" and "Service process limit" settings
under admin → Settings → Sandbox, default 1 GB and 512, read as each
container is created), no
restart policy, no published ports; it is stopped and removed with its
data a day after the space last ran a command, or when the chat
stops it. **The allow-list** is the organization's, at Organization →
Code services: the deployment starts with a handful of public images
(Postgres, pgvector, Redis, Valkey, MySQL, MariaDB, MongoDB, RabbitMQ,
SQL Server, Azurite) and an operator adds a whole private registry
(`myorg.azurecr.io`), a namespace on one (`myorg.azurecr.io/platform/*`)
or a single repository, with the credential a private registry is
pulled as (a service principal, a pull token): the secret is sealed by
this worker under `SANDBOX_ENV_SECRETS_KEY` (else `TOKEN_ENCRYPTION_KEY`),
the same key as the environment secrets, and never shown again.

**Scripts over staged files** (`docs/sandbox-connector-design.md`,
"`sandbox_run_python`"): the organization's **Python scripts over staged
files** setting registers `sandbox_run_python` in every chat with a
scratch space, letting a chat run Python it wrote over copies of the
person's own staged files: match two
spreadsheets by a key column, filter or total thousands of rows, convert
formats, with what the script writes staged back under the same quota as
any other file. Independent of workspaces (no checkout is involved), but
with the same arrangement for who runs it: the entrypoint keeps the
worker root so each run is dropped to its caller's own uid, and started
with **no network at all** — in a network namespace
made as root (`unshare --net`, which needs `CAP_SYS_ADMIN`) or, failing
that, a user namespace of the caller's own (`unshare -Un`, which needs
unprivileged user namespaces). `docker-compose.yaml` deliberately
withholds the capability from `worker-sandbox` (it drops every capability
and adds back only the seven setpriv, chown and kill need) and Docker's
default seccomp profile blocks the user-namespace route, so on a stock
deployment the worker proves at boot that neither works and then
**closes the verb** for every organization that has not accepted
otherwise: `sandbox_run_python` answers 503 `scripts_unavailable`,
`/health` reports `scripts: network_only` and the web app stops offering
the tool — because the tool tells the model there is no network, and
running with one anyway would make that a lie. The
supported way to open it is **user-namespace isolation on the host**:
`"userns-remap": "default"` in `/etc/docker/daemon.json` (then restart the
daemon; existing volumes need their ownership shifted once, see Docker's
userns-remap documentation). Under it the container's root is an
unprivileged uid on the host, a breakout lands as nobody, and the kernel
lets the worker make the namespaces it needs without any capability the
container does not already hold; the same setting is worth turning on
for the whole stack regardless of scripts. A seccomp profile that allows
`unshare`/`clone` with `CLONE_NEWUSER|CLONE_NEWNET` is the narrower
alternative. Do **not** answer with `cap_add: [SYS_ADMIN]` — it is most
of root, in the one container that runs other people's code. To accept
scripts running on the container's network instead, an admin turns on
the organization's **Allow scripts on the worker's network** setting:
the verb is served for that organization, the tool's description tells
the model the script has the worker's network, and every result says so
too.
The image carries the interpreter at `/opt/sandbox-python` with the data
libraries (pandas, numpy, openpyxl, XlsxWriter) and the document
libraries a script authors or updates a Word document, a deck, a PDF or
a workbook with (python-docx, python-pptx, reportlab, pypdf, Pillow,
matplotlib), all pinned in `docker/Dockerfile` and listed in
`SCRIPT_LIBRARIES` (`packages/connector-sandbox`); the worker probes the
list at boot and warns about any it cannot import. `SANDBOX_PYTHON`
points at another interpreter — one missing those libraries answers the
scripts that import them with a traceback, so give it the same set. A run's directory is made under
`SANDBOX_RUNS_DIR` (default `/runs`, no volume: nothing outlives its
run) and its address space is capped at the organization's "Script
memory" setting (admin → Settings → Sandbox, default 2 GB, read as each
run starts) — raise `SANDBOX_WORKER_MEMORY` with it if several people run
large joins at once, since runs share the container's limit with the
browser and the language servers. Bounds that are not settings: one run
per person at a time and four per worker, ten minutes at most, 64
processes, 50 input and 50 output files per run.

**Upgrading to migration 152** (the sandbox switches moved into org
settings): run the migration with the same `.env` the web app had — the
`migrate` service in both compose files passes `SANDBOX_BROWSER_ENABLED`,
`SANDBOX_CHARTS_ENABLED`, `SANDBOX_WORKSPACES_ENABLED`,
`SANDBOX_SERVICES_ENABLED`, `SANDBOX_SCRIPTS_ENABLED` and
`SANDBOX_SCRIPTS_ALLOW_NETWORK` through for exactly this — and every
organization that exists gets each variable that is SET as its own
setting, so nothing changes for anyone. A variable that is unset writes
nothing, and the organization stays on the default (off). Afterwards the
variables are unread: delete them from `.env`, and turn features on or
off per organization under admin → Settings → Sandbox. A new organization
starts with every sandbox feature off.

**A sandbox per person, agent and space (opt-in):** instead of a shared
sandbox worker, the sandbox orchestrator (`worker-orchestrator`, the
`orchestrator` compose profile) makes each scope a sandbox of its own on
first use — a container on this host's Docker engine, or a microVM in an
Azure Container Apps sandbox group — suspends it after 15 idle minutes
and evicts it after 24 idle hours: what it holds is archived, compressed,
to the organization's storage and unpacked into the scope's next sandbox.
Set `SANDBOX_ORCHESTRATOR_URL` and `SANDBOX_ORCHESTRATOR_API_KEY` in
`.env`, start with `--profile orchestrator --scale worker-sandbox=0`,
and then set sandboxes up as an operator under **Organization →
Sandboxes**: where they are made, the identity, the idle rules and what
each is started with are stored sealed in the database, not in `.env`,
and the orchestrator picks a change up without a restart. A sandbox has
no database access and is created with no secret but its own key: its
worker makes its data store calls through the orchestrator and is handed
its secrets sealed under that key; each of those calls is held to the
people that sandbox serves. The
orchestrator is the only container holding the engine's socket; no
sandbox does. Code space services run inside each sandbox on an engine
of its own (Podman) — on Azure as they are, on this host's Docker only
with “Run sandboxes privileged” (a developer's machine).
On Azure, leave the page's **Disk image** blank: the orchestrator has the
sandbox group build the sandbox image for its own release (pulled from
`docker.io/scotteremiaroden/renkei-sandbox:<commit>`, or the repository the
page names) and makes sandboxes once it is ready — a few minutes after the
first save and after each upgrade, nothing on a restart. Until then a call
is told the sandbox is starting. A sandbox must run the orchestrator's
release; an image imported by hand from another one fails after it boots.
Sandboxes made before an upgrade are archived and removed as each goes
idle, and made again from the new release on their scope's next call
(run `migrate` first: migration 202).
**Test connection** on that page makes a real test sandbox from the setup
and waits for its worker to answer before removing it. It runs on the
orchestrator as a job the page reads every few seconds — each step shown,
a Cancel button while it runs — so no request is held open: a locked phone
or a proxy's idle timeout loses nothing, and the page opened again shows
the same test. `docs/sandbox-orchestrator-design.md` has the page's fields, the Azure
setup, and the list of what still runs the old way. Run `migrate` first
(migrations 180 to 182).

**More than one sandbox replica:** fine on one host, because Compose
replicas of a service share its named volumes — and the sandbox worker
keeps nothing about checkouts or staged files in memory; every verb loads
the row from Postgres and reads the disk. So `scale: N` works as long as
the service mounts BOTH volumes, `renkei-sandbox-data:/data` and
`renkei-sandbox-workspaces:/workspaces`. Mount only the first and each
replica keeps its checkouts in its own writable layer: a clone lands on
one replica and the next call, on another, finds nothing and reports the
checkout gone (and a recreate wipes them all). Two things stay per
replica whatever the volumes: nothing, once `/data` is shared and the
worker has `SANDBOX_ENV_SECRETS_KEY` (else `TOKEN_ENCRYPTION_KEY`) —
unlocked browser secret keys are sealed onto `/data` for their window
(above), and browser sessions carry over — after every call the
worker seals the session's cookies, page URL and last refs onto `/data`
under a key derived from `SANDBOX_ENV_SECRETS_KEY` (else
`TOKEN_ENCRYPTION_KEY`) and the caller, and whichever replica answers
next resumes from it (`docs/sandbox-connector-design.md`, "Across
replicas and restarts"); without either key, sessions stay per replica
and the worker says so at boot. Each replica's sweep removes
only bytes it can see and leaves the rest a day past expiry, so replicas
on separate disks (several hosts) never delete each other's rows early.

**Each caller is served by one instance.** Much of what the sandbox
holds for a caller is one instance's alone — a notebook's kernel, an
editor's language servers, a preview's process — and Compose's DNS sends
each call to whichever replica it likes. So the app does not use the
shared address for a caller's calls. Every instance writes itself into
`sandbox_instances` at boot (its name and its own address) and touches
the row every ten seconds; the app assigns each caller — a person, or a
code space — to one live instance on their first call
(`sandbox_assignments`) and sends every later call for them straight to
it (`packages/sandbox-client` routing). The shared `SANDBOX_WORKER_URL`
is still what the app is given: it is used for what any instance answers
alike, and for everything until an instance has registered.

An **agent** has an assignment of its own (`agent:<id>` in
`sandbox_assignments`), separate from its owner's: every run of the
agent is served by the same instance, and a person's agents are spread
over the instances rather than all sharing the one their own chats use.
An agent's calls are still its owner's — the owner's scratch space,
variables and uid — so this decides only where they run. It leans on the
shared `/data`: a file an agent staged is on the agent's instance, and
the owner opening it from the app is served by theirs, which finds it
only on a disk the two share. Without that disk, an agent's staged
files and its browser session are its own instance's alone.

- An instance whose row has not been touched for 45 seconds is taken for
  gone, and its callers are moved to another on their next call. What it
  held for them is made again there: a kernel starts fresh (the notebook
  says so), a preview is started again, and a repository that is not on
  the new instance's disk is cloned again — uncommitted changes in a
  checkout that only the lost instance had are lost with it.
- An instance keeps its callers across a restart when it comes back
  under the same name within that time. The name is the container's
  hostname unless `SANDBOX_INSTANCE_ID` is set: a restarted container
  and a StatefulSet's pod keep theirs; a container made afresh (a new
  image under `scale: N`) is a new instance, and callers are spread over
  the new ones. With the shared volumes above their checkouts are still
  there; without, give instances stable names and their own disks.
- Nothing has to be set for the app to find an instance. Each
  advertises every address it has on the worker's port (it is usually on
  more than one network: the app's, and its own for its database) and the
  app uses the one that answers from where it is. Set
  `SANDBOX_WORKER_ADVERTISE_URL` only where none of those is the way in
  (a pod's stable DNS name behind a NAT, say). A process that can reach
  no instance directly keeps using the shared address, as before.
- Sharing `/workspaces` and `/data` between instances is no longer what
  makes several of them work. It is what lets a caller moved off a lost
  instance find their checkout and staged files where they land; without
  it they are cloned and staged again.

**Horizontal scale:** either process may run as N instances. Claims take
row locks (`FOR UPDATE SKIP LOCKED`), and messages sharing an ordering key
(one To Do list's index writes, one subscription's delta rounds, one room's
messages) are delivered strictly in order, one at a time, across all
instances — distinct keys drain in parallel. With docker compose, drop the
hardcoded `container_name` and use `--scale embeddings-worker=N`.

**Dead letters:** each queue pairs with a `*_dead_letters` table
(`events_dead_letters`, `embedding_jobs_dead_letters`,
`batch_job_messages_dead_letters`). A message that
spends its retry budget (5 deliveries, exponential backoff) MOVES there
with its last error. Reprocess after fixing the underlying fault via
`@renkei/queue`'s `deadLetters.requeue(ids)` (fresh attempt budget,
original order restored), or inspect/purge with `list`/`purge`.

Both services are declared in `docker-compose.yaml`. Deploy them together
with migration 030 (`embedding_jobs` + dead-letter tables): the migration
must run first, and both worker containers must restart on the new image
in the same rollout — jobs enqueued by new code into `embedding_jobs` are
only consumed by the new embeddings worker.

## Restarts and Graceful Shutdown

Every process stops cleanly on SIGTERM (what `docker compose stop`, a
rolling deploy and a scale-in send), and the work that was in flight
survives the restart rather than hanging until a janitor gives up on it:

- **`renkei` (web app)** — a chat turn runs inside the web process
  (Next's `after()`). On SIGTERM every running turn suspends itself:
  its rows stay as they are, marked for recovery, and the process exits.
  Every web process runs a recovery sweep (every 10 s) that picks such
  turns up — including turns whose heartbeat went stale, which is a
  process that was killed outright — and carries them on from where the
  rows say they were; the thread shows a note that the service restarted
  and the reply resumed. Three resumes of one turn end it as interrupted.
  See `docs/chat.md`, "Shutdown and recovery".
- **`worker-agents`** — the engine checks at every checkpoint (before a
  step, a model call, a tool call) whether the process is stopping, and
  hands the run's job back to the queue untouched: pending again, no
  attempt spent, so the next executor resumes the run from that
  checkpoint at once instead of after the 30-minute claim lease.
  A bot's tool script (`execute_tools`, `docs/agents.md`) is told to
  stop at the same moment and has ten seconds to hand back what it had.
  The run is handed back with that call unanswered, and the next
  executor runs the program again from the steps it had finished.
- **`worker-sandbox`** — turns new requests away (503 `shutting_down`),
  kills every command in flight so each caller gets an `interrupted`
  answer (a `code_run` then reads "INTERRUPTED … run it again" in the
  chat, and the model runs it again), closes the browser, and exits.
  The web app retries reads of a checkout for a few seconds while the
  worker is away; a command or a write is never repeated on its own.
- **The other workers** finish the message they hold and stop.

`docker-compose.yaml` gives these three containers a `stop_grace_period`
above Docker's 10-second default (30 s, 45 s for `worker-agents`, whose
next checkpoint may be a model call away); a platform that sends SIGTERM
itself should allow the same. A process killed before it can do any of
this — SIGKILL, a node lost — is covered by the same recovery paths on a
slower clock: the web app's sweep after a minute of silence, the queue's
lease for agent runs, the chat janitor after fifteen minutes as the
backstop.

## Deployment Options

`docker-compose.yaml` is the only supported shape. Renkei is nine first-party
images run as thirteen services (Postgres, the migration job, the web app, the
interactive, embeddings, agents and batch-jobs workers, the fileshares,
OnBase, Mirth and ADManager connector workers, the delegate and the
sandbox), wired to each other by service name; a single Node process on
Vercel or under systemd cannot run it, and an earlier version of this guide
carried sample Dockerfiles, a compose file and a systemd unit for a
single-process gateway that no longer describe the system (Node 20, a
Postgres port published on every interface, none of the required keys).
Use the compose file, set the variables in "Environment Setup", and put
TLS in front of it (see "Nginx Reverse Proxy"). Node 24 is required.

## Nginx Reverse Proxy

```nginx
upstream jira_mcp {
  server 127.0.0.1:3000;
}

# Keep-alive must survive ordinary requests: only actual WebSocket upgrades
# should send `Connection: upgrade`, everything else keeps its connection.
map $http_upgrade $connection_upgrade {
  default upgrade;
  '' close;
}

server {
  listen 80;
  server_name yourdomain.com;
  return 301 https://$server_name$request_uri;
}

server {
  listen 443 ssl http2;
  server_name yourdomain.com;

  ssl_certificate /etc/letsencrypt/live/yourdomain.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/yourdomain.com/privkey.pem;

  # SSL configuration
  ssl_protocols TLSv1.2 TLSv1.3;
  ssl_ciphers HIGH:!aNULL:!MD5;
  ssl_prefer_server_ciphers on;

  # The largest request body is one part of an upload: 100 MiB,
  # whatever the file's size (see "Large files through
  # the proxy" below). The same bound covers a one-request upload to
  # /api/upload/{slotId}, which takes at most the direct attachment
  # limit (100 MB at most). Without this, nginx's 1 MB default rejects
  # any real file with an HTML 413.
  client_max_body_size 128m;
  client_body_timeout 300s;

  # Security headers
  add_header Strict-Transport-Security "max-age=31536000" always;
  add_header X-Frame-Options DENY;
  add_header X-Content-Type-Options nosniff;

  location / {
    proxy_pass http://jira_mcp;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_cache_bypass $http_upgrade;
    # Match the app's upload timeout (120s): large multipart uploads to
    # Jira/Graph legitimately take minutes on slow links. The app aborts
    # its own upstream calls at 15s (reads) / 120s (uploads), so nginx
    # should never be the layer that gives up first.
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;
  }

  # Uploads in parts and downloads: bytes pass straight through, in both
  # directions, and a slow link gets the time one part needs.
  location ~ ^/api/(uploads/|upload/[^/]+/parts/|chat/attachments/) {
    proxy_pass http://jira_mcp;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_max_temp_file_size 0;
    proxy_read_timeout 600s;
    proxy_send_timeout 600s;
  }
}
```

### Large files through the proxy

A file of any size reaches the app as parts of at most 100 MiB
(`docs/streaming-uploads-design.md`), each its own `PUT`, three at a
time for one upload. What the proxy has to allow follows from that, not
from the "Largest upload" setting:

- **Body size**: one part and a little over — `client_max_body_size
128m`. Raising "Largest upload" to terabytes needs no change here.
- **Do not buffer** the part routes (`/api/uploads/…/parts/…`,
  `/api/upload/{slot}/parts/…`) or downloads (`/api/chat/attachments/…`):
  with `proxy_request_buffering` on, every part is written to the
  proxy's disk before the app sees a byte; with `proxy_buffering` on and
  a temp file allowed, a terabyte download is spooled to the proxy's
  disk as fast as the app can send it.
- **Timeouts** are per request, and a request is one part or one
  download. A 100 MiB part on a 5 Mbit/s uplink takes about three
  minutes, so give the part routes 300–600s of `client_body_timeout`
  and `proxy_send_timeout`/`proxy_read_timeout`. `proxy_read_timeout`
  counts the gap between two reads, not the whole download, so it does
  not cut a long download that is still moving.
- **Resuming**: a download answers `Range` and `If-Range`; pass both
  headers through (nginx does by default) and do not cache these
  responses. An upload that lost a part sends that part again; nothing
  at the proxy has to remember it.
- **Pausing and the session**: every part and every range request is
  checked against the session, so a sign-in that lapses mid-file stops
  it until the person signs in again; the parts already stored are kept
  for a week.
- Any other proxy needs the same four things: a body limit of 128 MB
  or more, no request or response buffering on those paths, idle
  timeouts of minutes, and `Range` passed through. Azure Front Door and
  Application Gateway cap a request body (check the SKU's limit against
  100 MiB) and close a connection idle past their own timeout.

Storage is bounded per person, not per organization: "Storage per
person" under Settings (100GB by default, 0 for no limit) is how much
one person's files may add up to. Size the blob account for the people
you have, and for the transfers a worker moves at once.

### The out-of-band upload endpoint

File uploads never travel inside a tool call. A `*_request_*_upload` tool
(`jira_request_attachment_upload`, `jsm_request_attachment_upload`,
`confluence_request_attachment_upload`, `onedrive_request_document_upload`,
`sharepoint_request_document_upload`,
`outlook_request_draft_attachment_upload`) mints a single-use slot that
expires in 15 minutes, and the client sends the RAW bytes to
`POST /api/upload/{slotId}` with the opaque bearer token in the
`Authorization` header — from a shell via `curl --data-binary`, or through
the browser page `GET /api/upload/{slotId}` serves (the token rides the URL
fragment, so it never appears in server logs). Only the SHA-256 of the token
is stored; the claim is atomic, so a token works exactly once.
`check_file_upload` reports the outcome. `PUBLIC_BASE_URL` must be set (or
the request's origin is used) for the minted URLs to be reachable.

### Troubleshooting: uploads fail or tool calls "hang"

- A tool call that stalls at EVERY file size, while small probes answer
  instantly, is almost never the server: it is the LLM client generating
  file content as base64 tool-call output tokens (a 1 MB file is hundreds of
  thousands of output tokens — the request never finishes streaming, and the
  server never sees it). That is why the base64 upload tools were removed;
  point the model at the `*_request_*_upload` flow instead.
- A 413 from `POST /api/upload/{slotId}` before the size limit you expect:
  check `client_max_body_size` (nginx's default is 1 MB).
- Check `proxy_read_timeout`/`proxy_send_timeout` cover the app's upload
  budget (120s).
- A large upload that fails part after part with 413: the body limit is
  below one part (100 MiB). One that stalls and then fails with 408 or
  504: the part routes' timeouts are shorter than a part takes on that
  link.
- "The file is … and you have … left of …": the person is at "Storage
  per person"; they delete files under Artifacts, or an admin raises
  the setting.
- A 410 from the upload endpoint means the slot expired (15 minutes), was
  already used, or the token is wrong — mint a fresh one.
- The app itself aborts stalled upstream calls at 15s (reads) / 120s
  (uploads) and reports a timeout error — if a request to the app still
  never returns, the layer eating it is in front of the app.

### A host of their own for code-space previews

A code-space preview is a repository's or a model's code answering in a
browser. Served on the app's own address, its pages run where the app's
session is and can call the app's API as whoever opened them. Give previews
a host name of their own and that stops: set **Preview host** under
admin → Settings → Code previews (for example `preview.example.com`, not the
app's own host), and point that host at the app's
`/api/code/preview-host/` path. The proxy does only that — the app decides
which preview a path names and who may see it:

```nginx
server {
  listen 443 ssl;
  server_name preview.example.com;
  # ssl_certificate / ssl_certificate_key for preview.example.com

  location / {
    # Everything on this host goes to the one prefix, path and query kept.
    proxy_pass http://127.0.0.1:3000/api/code/preview-host/;
    proxy_http_version 1.1;
    # The app answers this prefix only for the preview host: tell it which
    # host the request was for.
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_buffering off;
  }
}
```

With the host set, preview addresses (the ones a chat answers with, the
share links, `RENKEI_PREVIEW_URL` inside the preview) are on that host, and
the app's own preview paths redirect there instead of serving. A share link
is `https://preview.example.com/t/<token>/`. A member's preview is
`https://preview.example.com/p/<space>/…`: the first visit bounces through
the app, which checks the person's session and hands them a one-minute
ticket; the preview host then keeps its own cookie (`renkei_preview`,
12 hours) and checks space access on every request. That cookie is signed
with a key derived from `TOKEN_ENCRYPTION_KEY`, so rotating that key signs
everyone out of the preview host only. Previews on the one host can see each
other's cookies; they cannot see the app's. Leave the setting empty and
previews are served on the app's own address, as before.

## SSL/TLS with Let's Encrypt

```bash
sudo apt install -y certbot python3-certbot-nginx

sudo certbot certonly --standalone -d yourdomain.com

# Auto-renewal
sudo systemctl enable certbot.timer
sudo systemctl start certbot.timer
```

## Monitoring

### Health Check

```bash
curl https://yourdomain.com/api/health
# Expected: {"status":"ok"}
```

### Logs

View application logs:

```bash
# Systemd
sudo journalctl -u jira-mcp-gateway -f

# Docker
docker logs <container-id> -f
```

Rows shipped to the `logs` table are purged by the retention sweep after
the org's **Log retention** setting (admin → Settings), default 90 days.
Setting it to 0 keeps logs forever — an explicit opt-in. An org that never
set the dial moves from "forever" to 90 days on upgrade; set 0 before
deploying if that is what the org wants. Successful connector exchanges no
longer persist request or response bodies into these rows; failed ones
still do, `secure()`-encrypted.

### Backup and recovery

A restorable Renkei is four things, and the database dump alone is only
the first:

1. **PostgreSQL** (volume `renkei-postgres`). Dump through compose, so the
   user and database names are the ones the stack actually uses:

   ```bash
   docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
     > /backups/renkei_$(date +%Y%m%d).dump
   find /backups -name 'renkei_*.dump' -mtime +30 -delete
   ```

   Restore into an empty database with `pg_restore` before starting the
   application services, then start `migrate` so the schema lands at the
   version of the images you run. A managed Postgres has its own backup;
   use it and test the restore.

2. **The blob store** (chat attachments; the Azure container or the
   `BLOB_STORE_LOCAL_DIR` directory, see "Chat attachments"). The
   database holds the rows and the store holds the sealed bytes: a
   database restored without its blobs has attachments that cannot be
   opened, and blobs without the database cannot be found. Snapshot the
   two together, or use the storage account's own versioning and soft
   delete.

3. **The sandbox volumes** (`renkei-sandbox-workspaces`, the code
   workspaces and their checkouts; `renkei-sandbox-data`, short-lived
   sealed files that expire in hours). Back up the workspaces if people
   keep uncommitted work there; `renkei-sandbox-data` need not be.

4. **The keys** (`.env`). Everything sealed in the database is
   unreadable without `TOKEN_ENCRYPTION_KEY` (and
   `CONTENT_ENCRYPTION_KEY`, `SANDBOX_ENV_SECRETS_KEY`,
   `LOG_ENCRYPTION_KEY` and the delegate's caller keys, where set). Keep
   `.env`, and every key a rotation has retired while a backup still names
   it, in a secrets manager, separately from the database backups: a
   backup stored with its keys protects nothing, and keys lost with the
   host make every backup worthless. People's own user keys are held in
   their browsers, not in `.env` or the database, so there is nothing of
   them for you to back up; the delegate's delegations are memory-only, so
   background work resumes as people sign in again after any restart or
   restore (`docs/delegate-key-design.md`).

Restore order: keys in the environment, then Postgres, then `migrate`,
then the blob store, then the rest of the stack. Practice it on a scratch
host before you need it: sign in, open an old chat with an attachment, and
open a connector's settings page, since each reads through a different key.

## First-run setup

A Renkei deployment serves exactly one organization. Until its identity
provider is configured nobody can sign in, and operator identity is itself
derived from OIDC — so the first configuration cannot be gated by a session.
It is gated by a **setup secret in the app's environment** instead:

1. Set `SETUP_SECRET` on the web app (in `.env` for compose; at least 16
   characters, `openssl rand -base64 32` makes a good one) and start it with
   the database migrated. The secret is never stored or logged: the server
   compares what the form presents against the variable, nothing more. (Why
   not the server log, where an earlier build minted one: the log store is
   readable through the app's own log viewer, so a secret written there
   outlives its purpose. Why not "from localhost": behind a reverse proxy
   the peer address is the proxy's, so that means either nobody or
   everybody.)
2. Open `/setup` (a signed-out visit to any page redirects there while no
   provider exists). Without a usable `SETUP_SECRET` the page says so and
   offers no form. Enter the OpenID Connect discovery URL, client id and
   secret, the claim mapping that decides who is an operator (role claim and
   the values that mean operator and user), the groups claim if an
   organization's connector accounts are opened by group (connectors and
   the organization's bots are restricted by role, in Renkei), and
   the setup secret. The form posts to `POST /api/oidc` with the
   `X-Renkei-Setup-Secret` header.
3. Sign in with an account that carries the operator value. Every later
   change to the provider is operator-only (Settings → Identity), `/setup`
   redirects home once a provider exists, and `SETUP_SECRET` is ignored from
   then on — remove it from the environment.

Renkei keys some provider checks on the sign-in email (the `email` claim,
else `preferred_username`). That claim must be immutable and verified at the
IdP: a person who can set their own email can be taken for someone else. A
token whose `email_verified` is present and not `true` records no email, and
an email shared by two subjects resolves to nobody.

The organization's name, shown on the consent page, is the `organizationName`
org setting (default "Renkei").

### Making someone an administrator when no administrator can sign in

Roles are given to people in Renkei (Organization → Access), by an
administrator. When there is none who can sign in — the last one left, or
the identity provider's claim stopped giving the role — the identity
provider CLI (`tools/idp`, below) gives it straight in the database, to
someone who has signed in at least once, by their sign-in email or subject:

```bash
DATABASE_URL=... pnpm --filter @renkei/idp-cli idp admin ada@example.com
```

It needs the database URL and nothing else, works with the app stopped, and
takes effect at the person's next request. Holding the database is the
authority: there is no standing super admin account and no secret to keep.

### Replacing the identity provider's client secret when nobody can sign in

Every change to the identity provider in the app needs an operator session,
and a session needs a sign-in. So once the provider's client secret has
expired (or the client was re-registered) before an operator replaced it in
Settings → Identity, nobody can sign in to fix it: sign-in ends at "Failed
to exchange code for token", and the server log has "the IdP refused to
exchange the sign-in code".

The identity provider CLI (`tools/idp`) changes the record straight in the
database. It is not in any image: run it from a checkout of the repository,
on a machine that can reach the database, with the web app's `DATABASE_URL`
and `TOKEN_ENCRYPTION_KEY` (or `TOKEN_ENCRYPTION_KEYS`) in the environment.
Holding those two is the authority; the tool asks for nothing else.

```bash
pnpm install
export DATABASE_URL=postgres://…            # the web app's
export TOKEN_ENCRYPTION_KEY=…               # the web app's

pnpm --filter @renkei/idp-cli idp show                  # what is stored (never the secret)
pnpm --filter @renkei/idp-cli idp set --client-secret   # asks for the new secret, not echoed
```

The secret is never taken from the command line. `--client-secret` reads it
from a prompt, from standard input when piped
(`vault read … | pnpm --filter @renkei/idp-cli idp set --client-secret`), or
from `IDP_CLIENT_SECRET`. It is sealed with the encryption key the same way
the app seals it, and the app reads it on the next sign-in: no restart.

`set` changes only the fields it is given, so the same tool repairs a
re-registered client or a wrong claim mapping: `--client-id`, `--issuer`
(the `issuer` of the provider's discovery document, https), `--role-claim`,
`--operator-value`, `--user-value`, `--groups-claim` (an empty value clears
one of the last four). It does not create the first record; that is first-run
setup above. `show` also says when the key in the environment does not open
the stored secret, which is the other way sign-in breaks for everyone (the
wrong `TOKEN_ENCRYPTION_KEY` on the web app).

### Upgrading a deployment that was multi-tenant

Migration `153-single-organization` removes the tenant model: it refuses to
run while the database holds more than one row in `tenants` (move the others
out or delete them first), then drops the `tenant_id` column from every table
and the `tenants` and `tenant_domains` tables, renames `settings`,
`oidc_config` and `jira_sites` to `settings`, `oidc_config` and
`jira_sites`, and records the organization's former id as the
`legacy_key_domain` setting. That setting is how keys and storage paths that
were derived with the organization id keep working: pre-enrollment
key-encryption keys (`USER_KEY_ENCRYPTION_KEY`), the sandbox worker's sealed
browser sessions, held secret keys and exec uids, and chat attachment blob
keys (`chat/<domain>/<id>`) all read it. Do not delete the row.

URLs lose their organization segment: pages move from `/<slug>/…` to `/…`,
API routes from `/api/tenant/<id>/…` to `/api/…` and `/api/admin/<slug>/…` to
`/api/admin/…`, the MCP endpoint from `/api/mcp/<id>/<transport>` to
`/api/mcp/<transport>` with issuer `<base>/api/mcp`, and webhook receivers
drop their `<id>` segment (re-register WebEx, Microsoft Graph, Zoom, GitHub
and Bitbucket webhooks after upgrading, or let the workers' health sweeps
re-create the ones they manage). MCP clients re-register against the new
issuer; the browser session cookie is `renkei_session`, so everyone signs in
again once.

### Bitbucket pull request webhooks

Chats watching a Bitbucket pull request hear about its pipeline and reviews
through one webhook on the workspace, which covers every repository in it.
It is registered from **Code spaces → Targets**, on the Bitbucket service
account's card, and that is the only way: Bitbucket's own settings pages
make repository webhooks only, and a webhook added there by hand (carrying
the secret in an `X-Renkei-Webhook-Secret` header or a `?secret=` query) is
no longer accepted. After upgrading, register the workspace's webhook and
delete any hand-made ones from the repositories; until then nothing
arrives, and their deliveries are answered 401.

The service account needs credentials of its own (an OAuth consumer, a
workspace access token, or a bot account's API token — not the Bitbucket
connector's consumer) with the Webhooks permission and read access to
repositories and pull requests, and Bitbucket lets only a workspace owner
add a workspace webhook. The deployment's public address must be reachable
from Bitbucket. The secret Bitbucket signs with is made at registration
and stored on the Bitbucket connector; nothing is typed.

### GitHub pull request webhooks

Chats watching a GitHub pull request hear about it through the GitHub
App's one webhook (`/api/webhooks/github/<tenant id>`, signed with the
Webhook secret set on the GitHub connector). The App's registration must
subscribe to three events: **Workflow runs**, **Pull request reviews** and
**Pull requests**. The third is how a merge made on GitHub itself is
heard, so that a chat watching the pull request's pipeline goes on to the
pipeline the merge starts on the branch it went into. After upgrading, add
**Pull requests** to the App's subscribed events (its Permissions & events
page; the Pull requests permission it already has covers it). Until then a
merge made from the chat or by the watch's own merge-when-green is still
followed; one made on GitHub is noticed only when the chat next reads the
pull request's status.

## Sessions, tokens and revocation

- Browser sessions end after 30 days, or after the org's **Browser session
  idle timeout** (admin → Settings, default 12 hours) without a request —
  whichever comes first.
- MCP refresh tokens rotate on every use (migration 147): each refresh
  returns a new `refresh_token` and retires the presented one; presenting a
  retired token again revokes that whole token family and the subject's
  access tokens for the client. Rotation never extends the family's
  lifetime (**Refresh token lifetime**, default 7 days), and a refreshed
  token takes the roles of the subject's newest live browser session when
  one exists, the original roles minus `renkei-operator` otherwise (an
  always-on client regains operator tools by signing in again). Refresh
  never asks the identity provider, so **Sign out everywhere** below is the
  offboarding step: it is what ends a person's MCP access.
- Operators end a person's access from admin → Access: **Sign out
  everywhere** deletes their sessions, access tokens and refresh tokens and
  writes a `user.sessions_revoked` audit event; disconnecting a connector
  grant there also deletes that person's MCP tokens.
- The legacy sessions endpoint (it read the unused `jira_sessions` table) is
  gone.
- Connecting an MCP client (migration 151) stops at a **consent page**
  (`/oauth/consent`) that names the client, where its access would go and
  as whom it would act; the code is minted only when the same browser
  session that was shown the page answers Allow. Every client must use
  PKCE with `S256` (the server metadata advertises nothing else), and a
  redirect URI must be `https`, `http` on the loopback interface (any port,
  for a local app), or a native app's own scheme — plain `http` to any other
  host is refused at registration and at authorization. **Dynamic client
  registration** is off for an organization that never set it; every
  organization that existed before this migration keeps it on (the old
  default was written as its explicit setting). Turn it on under admin →
  Settings → MCP clients & tokens while people are connecting clients.
  Consent answers and self-registrations are audited
  (`oauth.consent_granted`, `oauth.consent_denied`, `oauth.client_registered`).

## Security Checklist

- [ ] HTTPS enabled (TLS 1.2+): the app is published on 127.0.0.1:3000 only and session cookies are `Secure`, so put a TLS-terminating reverse proxy in front of it and set `PUBLIC_BASE_URL` to its https address (the app refuses to start without it). This box is yours to tick
- [x] Environment variables set (no secrets in code)
- [x] Database password strong (16+ characters, mixed case, symbols)
- [x] Regular database backups
- [ ] PostgreSQL firewall rules (only app can connect) — the bundled `postgres` service publishes no port; keep it that way, and firewall a managed Postgres to the compose host
- [x] Failed login attempts logged
- [x] Rate limiting: app-level, in-process fixed windows (`apps/web/lib/inbound-rate-limit.ts`; per forwarded client address AND a per-endpoint ceiling, so a spoofed address cannot widen the budget; N replicas multiply the ceiling). OIDC sign-in start 30/min per client, 600/min overall; OAuth token endpoint 60/min per client, 1,200/min overall; dynamic client registration 10 per 10 min per client, 100 per 10 min overall (and per the system-level endpoint); inbound webhooks 600/min per client, 6,000/min per provider; voice 120/min per person. Webhook routes also refuse a missing or malformed signature header before any config or database read, and cap bodies at 1 MiB (413). Add nginx `limit_req` in front for a ceiling that holds across replicas.
- [x] Security headers set by the app itself (`apps/web/lib/security-headers.ts`, via `next.config.ts`): `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` (camera/geolocation/payment denied, microphone self), `X-Frame-Options: DENY` + `frame-ancestors 'none'` except on the chat's framed widget/mockup routes, `Strict-Transport-Security` when `PUBLIC_BASE_URL` is https **at `next build`** (the headers are decided at build; the published images are built without it, so set HSTS at your proxy), `X-Powered-By` removed. Content-Security-Policy is REPORT-ONLY — it still carries `'unsafe-inline'` for scripts and styles until per-request nonces are wired; nothing collects reports yet (no `report-uri` or `report-to`), so it observes nothing until you add a sink or read the browser console.
- [x] CORS configured properly
- [x] SQL injection prevention (using Kysely ORM)
- [x] CSRF protection (OAuth state rows are single-use and bound to the starting browser by an httpOnly cookie plus the session subject — sign-in `oidc_state_`, connector flows `connect_state_`; the MCP consent answer is bound to the session that was shown the page and must be posted from this origin)
- [x] XSS protection (React escaping; `dangerouslySetInnerHTML` only for the theme bootstrap script in `components/theme-script.tsx`, whose content is a constant)
- [x] PHI access trail append-only against the application (`phi_access_events`, below); against a holder of the connection string only with the separate runtime role ("Database roles")

### PHI access trail

Every read, search, export or download through the Mirth, OnBase and
file-share tools — by a person or by one of their agents — writes one row
to `phi_access_events` (migration 141): who (OIDC subject, and the agent
and run when an agent called), which connector and instance or share,
which tool, and the record reached **by identifier only** — channel and
message id, OnBase document id, a SHA-256 of the share path. Never
content, never a search's text, never a path. A Mirth read or search also
posts Mirth's own `_auditAccessedPHIMessage` / `_auditQueriedPHIMessage`
event on the instance, best effort, so Mirth's event log agrees.

Operators read it at `GET /api/admin/phi-access?subject=<oidc
subject>&limit=100&before=<ISO date-time>` (operator role; without
`subject` the org's whole trail, newest first).

The table is **append-only by trigger**: the application's `UPDATE` and
`DELETE` statements are refused by every role that has no right to change
the trigger. That is not "whatever role connects": the **owner** of the
table, which on the default single-role layout is the role every service
uses, may disable or drop the trigger (no superuser needed), and a
`REVOKE` on an owner is a no-op. So with one role the trail is protected
against the application's own code paths, not against a holder of the
connection string. To protect it against that too, run the services as
the non-owning runtime role ("Database roles" above), which holds
`INSERT` and `SELECT` on this table and nothing more; `migrate` sets that
up. Retention is a deliberate act of the owner (or a superuser), never the
application's: `ALTER TABLE phi_access_events DISABLE TRIGGER
phi_access_events_no_update_delete;`, prune, then `ENABLE` it again — and
prefer archiving the pruned rows first. The platform audit log
(`audit_events`, trigger from migration 177) and the delegate's access log
follow the same rules. A failed insert is logged at `warn`
(`component=phi-access`); the read it describes still returns.

### Upgrading to migration 155 (agents become instructions)

Agents stop being step plans: each is a structured instruction prompt and a
tool selection, run autonomously inside two org limits — **active minutes
per run** (`agentRunTimeoutMinutes`, default 30; waiting on a person does
not count) and **tool calls per run** (`agentRunToolCallBudget`, default 150) — and every change an agent makes is staged for acceptance and carried
out by the agents worker's action executor (docs/agents.md). The migration:

- converts every agent's steps into instructions (the plan becomes a
  numbered Approach) and its tools into a selection; an agent that gated no
  step converts with "accept proposed actions automatically" on, so it keeps
  acting where the org's policy let it act unattended before. The step
  documents are kept, unread, in `agents.legacy_steps` /
  `agent_runs.legacy_steps_snapshot`;
- **cancels every run still queued, running or waiting** (error kind
  `converted`) and expires their open cards — a half-walked step plan cannot
  continue as a conversation. Drain or let pending approvals settle first if
  that matters to you;
- leaves an explicitly saved `agent_run_timeout_minutes` as it is: an
  organization that saved its settings page before this release keeps the
  old 15-minute value until an admin raises it. The step-count and
  per-step attempt ceilings are no longer read.

Ship the web app and the agents worker together: the worker must handle the
new `actions` job type, and the web app no longer offers the step builder.

### Sealed agent content

An agent run's turn detail (`agent_run_steps.detail`: the opening
message, the model's replies, tool calls and results, the run's summary
and result) and the agent's
memory (`agent_memories.content`) are sealed under the run owner's
**automation key** — the key their agents already run with — as one
`uenc1:` envelope per row, sealed and opened by the delegate. The run
page, the debug export and the memory panel open them as the owner; when
the owner's automation delegation is not live (they have not signed in
within their window, or paused their agents) those views show the same
"content unavailable" marker the chat shows for a locked row, and an
agent run that cannot seal or open its own rows is parked for retry
rather than written in the clear.

Memory rows written before this build are read as they are until moved.
After deploying, from the agents worker's environment (it needs
`DATABASE_URL`, `DELEGATE_WORKER_URL`, `DELEGATE_WORKER_API_KEY`):

```
pnpm --filter @renkei/worker-agents rekey-agent-memories            # seal every plaintext row
pnpm --filter @renkei/worker-agents rekey-agent-memories --dry-run  # count them first
```

Rows of an owner whose automation delegation is not live are skipped and
counted; run it again after they sign in, until it reports nothing left.
Existing plaintext attempt details are left as they are (runs are pruned
by `agentRunRetentionDays`; every new attempt is sealed).

`AGENT_LLM_DEBUG_WIRE=true` on `worker-agents` makes a model-error log
line carry the verbatim provider request body (wrapped for encryption at
rest). Off — the default — the line carries only a content-free summary
of the request (field names, sizes, roles, the URL). Turn it on for a
reproduction, never leave it on.

## Troubleshooting

### Database Connection Failed

```bash
# Test connection
psql postgresql://user:pass@host:5432/db

# Check PostgreSQL is running
sudo systemctl status postgresql

# Verify firewall rules
sudo ufw status
```

### OAuth Redirect URI Mismatch

Error: "Redirect URI mismatch"

**Solution:** Ensure `PUBLIC_BASE_URL` matches OAuth app configuration exactly:

- App setting: `https://yourdomain.com`
- The connector's redirect URI (admin → Connectors): `https://yourdomain.com/api/oauth/callback`
- `PUBLIC_BASE_URL`: `https://yourdomain.com`

### Token Encryption Errors

Error: "TOKEN_ENCRYPTION_KEY must decode to 32 bytes" (or the same of
`TOKEN_ENCRYPTION_KEYS`, `LOG_ENCRYPTION_KEY(S)`, `CONTENT_ENCRYPTION_KEY(S)`)

The variable is set to something that is not a base64 32-byte key — a
truncated paste, a key with a trailing character, a comma-separated ring
with one bad entry (the whole ring is refused rather than the bad key
dropped, since dropping it would leave every row under it unreadable).
**Fix the value; do not regenerate it.** Every connector secret, model
API key, OIDC client secret and knowledge chunk the deployment holds is
sealed under the key that is set, and a fresh key opens none of them. To
move to a new key on purpose, follow the runbook below.

### Rotating TOKEN_ENCRYPTION_KEY

Secrets are sealed in an envelope that names its key (`v2.<kid>.…`, the
first 8 hex characters of SHA-256 of the key; rows from before rotation
existed are `v1.…` and name none), and every process reads its key as a
**ring**: `TOKEN_ENCRYPTION_KEYS=<current>,<previous>,...` — the first
key seals, every key opens (a `v2` by its kid, a `v1` by trying each in
turn). `TOKEN_ENCRYPTION_KEY` alone is a ring of one. Rotation is
therefore four steps, with no downtime and the old key kept until nothing
names it:

1. **Add the new key in front.** Generate it (`openssl rand -base64 32`)
   and set, on **every** service that has `TOKEN_ENCRYPTION_KEY` today
   (`.env` for the compose stack — the web app, every worker and the
   delegate read it):

   ```bash
   TOKEN_ENCRYPTION_KEYS=<new-key>,<old-key>
   ```

   Restart the services. From here new writes are sealed under the new
   key and existing rows still open under the old one. Nothing is
   unreadable at any point in this step; a service that has not restarted
   yet can still open everything (the new rows are the only thing it
   cannot, until it restarts).

2. **Rewrap what is still under the old key.** From a checkout, with
   `DATABASE_URL` and the same ring in the environment:

   ```bash
   TOKEN_ENCRYPTION_KEYS=<new-key>,<old-key> pnpm --filter @renkei/user-keys rewrap --dry-run
   TOKEN_ENCRYPTION_KEYS=<new-key>,<old-key> pnpm --filter @renkei/user-keys rewrap
   ```

   It walks `connector_configs.encrypted_secrets`,
   `llm_model_configs.encrypted_secrets`, `sign_in_providers.client_secret`,
   `platform_settings.vapid_keys`, `knowledge_chunks.content`,
   `sandbox_env_secrets.sealed` and
   `code_service_image_rules.registry_sealed`, `mcp_servers.encrypted_client_secret`
   and `delegate_signing_keys.sealed_private_key` in batches of 200, opens
   each `v1` or old-kid value with the ring and seals it again under the
   current key. It is resumable (a row already under the current key is
   never read again) and safe to run while the services are up (a row
   someone saves meanwhile is left as they saved it — under the new key).
   It exits 1 and names any row **no** key of the ring opens: that is a
   value sealed under a key that was dropped too early, and the fix is to
   put that key back behind the current one and run again. Do not go on
   while it reports any.

   `CONTENT_ENCRYPTION_KEY` and `SANDBOX_ENV_SECRETS_KEY`, when set apart
   from the token key, rotate the same way (`CONTENT_ENCRYPTION_KEYS`,
   `SANDBOX_ENV_SECRETS_KEYS`; the same `rewrap` run reads all three).
   `LOG_ENCRYPTION_KEYS` rotates with step 1 alone: there is nothing to
   rewrap, the ring keeps old log rows readable and retention ages them
   out. The sandbox worker's own sealed files on `/data` (unlocked secret
   keys for their window, browser sessions) are not rewrapped either —
   each expires in hours, and one that straddles the rotation asks its
   owner to unlock or sign in again.

3. **Verify.** A clean `rewrap` (0 unreadable) and, if you want to see it,
   `SELECT count(*) FROM connector_configs WHERE encrypted_secrets NOT LIKE 'v2.<new-kid>.%'`
   is 0 — the new kid is the first 8 characters of
   `echo -n "<new-key>" | base64 -d | sha256sum`. Open a connector's
   settings page and a chat that uses a configured model: both read
   through the new key now.

4. **Drop the old key.** Set `TOKEN_ENCRYPTION_KEYS=<new-key>` (or back
   to `TOKEN_ENCRYPTION_KEY=<new-key>`) everywhere and restart. Keep the
   old key in your secrets manager for a while regardless: a database
   backup taken before step 2 still needs it, and restoring one means
   putting it back behind the current key and running `rewrap` again.

**Binding secrets to their purpose (associated data).** Connector secrets,
model API keys, the OIDC client secret and knowledge chunks are sealed as
`v3.<kid>.…` envelopes bound to what they are (and, for connectors, which
connector), so a database writer cannot copy one into another column and
have the application decrypt it. Rows written before this release stay
`v1`/`v2` and keep working; they are rebound by an operator step, not
automatically. Once **every** service (web and workers) runs this release
(older ones cannot open `v3`), run from `packages/user-keys` with the
current rings: `pnpm rewrap --aad --dry-run`, then `pnpm rewrap --aad`
(resumable; exits 1 on rows the ring cannot open; SANDBOX secrets, registry
credentials and the VAPID key are not bound yet and are left alone). Until
it has run, a legacy credential copied into a knowledge chunk would still
be shown; after it, set `RENKEI_REQUIRE_AAD=1` on the services so legacy
envelopes are refused for the bound purposes. A plain key rotation keeps
the binding. Chunk bodies are bound to their purpose, not their row.

A key that has **leaked** is rotated the same way — the steps are in the
order that keeps the service up — but step 4 is the one that matters and
should follow the rewrap immediately; until it does, the leaked key still
opens every row the rewrap has not reached, and (on a service not yet
restarted onto the ring) seals new ones. Consider the connector secrets
themselves (OAuth client secrets, API keys) compromised and regenerate
them at their providers; the rotation protects what is written from here
on, it does not un-leak what was readable.

### High Memory Usage

If Node.js is using too much memory:

```bash
# Increase Node.js memory limit
export NODE_OPTIONS="--max-old-space-size=1024"

# Or in systemd service
EnvironmentFile=/opt/jira-mcp-gateway/.env.local
Environment="NODE_OPTIONS=--max-old-space-size=1024"
```

## Performance Optimization

### Database Connection Pooling

Already configured in `lib/db.ts` using node-postgres pool.

### Caching

Consider implementing:

- Redis for session caching
- CDN for static assets
- Jira API response caching (with TTL)

### Monitoring Query Performance

```sql
-- Enable query logging
SET log_statement = 'all';

-- View slow queries
SELECT * FROM pg_stat_statements ORDER BY mean_time DESC LIMIT 10;
```

## Version Upgrades

### Next.js Upgrades

```bash
npm update next
npm run build
npm start
```

### Node.js LTS Updates

- Current LTS: Node 24.x

Test thoroughly before upgrading production.

## Support

For issues:

1. Check logs: `journalctl -u jira-mcp-gateway -n 50`
2. Verify config: `echo $DATABASE_URL` (never commit .env files)
3. Test connectivity: `curl -v https://yourdomain.com/api/health`
4. Check database: `psql $DATABASE_URL -c "\dt"`

## Chat voice (speech service)

The chat's read-aloud and voice conversation need no environment variables: an org administrator configures the speech service under **Connector setup → Voice** (Azure AI Speech today — a region or a custom domain/private endpoint, an API key, a default voice and language), and the key is stored encrypted in `connector_configs` like every other org-wide credential. Until it is configured and enabled, nothing about voice is shown to anyone.

Two deployment details do matter:

- **The microphone needs a secure context.** Browsers only expose `getUserMedia` on `https://` origins (or `localhost`), so voice conversations work behind the TLS setup above and not over plain `http://` on a LAN address. Reading replies aloud has no such requirement.
- **Outbound access to the speech service.** The web app calls `https://{region}.tts.speech.microsoft.com` and `https://{region}.stt.speech.microsoft.com` (or the configured custom endpoint) from the server, never from the browser; allow those hosts from wherever `web` runs. The browser only ever talks to the app's own `/api/voice/*` routes, which are session-guarded and rate-limited per person.

The microphone tap is an audio worklet served as a static file (`apps/web/public/voice-capture-worklet.js`); a reverse proxy that serves `/public` assets must serve it with a JavaScript content type, which Next.js does by default.

### Setting up Azure AI Speech

1. **Create the resource.** In the Azure portal, _Create a resource_ → search for **Speech** (under Azure AI services) → _Create_. Pick the subscription and resource group, a **region** close to your users (every region with neural voices works; `eastus`, `westeurope`, `australiaeast` are typical), a name, and a pricing tier: **F0** is free (roughly half a million characters of neural speech and five hours of recognition a month, one request at a time) and is enough to try it; **S0** is pay-as-you-go for real use. An existing multi-service _Azure AI services_ resource works too — its key and region are accepted the same way.
2. **Copy the key and region.** On the resource, open _Resource Management → Keys and Endpoint_. Note **KEY 1** (either key works; keep KEY 2 for rotation) and the **Location/Region** value (`eastus`, not `East US`).
3. **Enter them in Renkei.** As an operator, open _Admin → Connector setup → Voice_. Set _Region_ to the region value and paste the key into _API key_. Leave _Custom endpoint_ blank unless you use a private endpoint (below). Choose a _Default voice_ and _Default language_ — `en-US-AvaMultilingualNeural` and `en-US` are sensible defaults; any voice from Azure's Voice Gallery is valid by its short name (for example `en-GB-SoniaNeural`, `de-DE-KatjaNeural`). Tick _Enabled_ and _Save_.
4. **Test it.** Press _Test connection_. It lists the resource's voices and reports how many came back, and warns if the default voice is not among them. From here the speaker button appears in every chat, and people pick their own voice, pace, language and wave colours under _Preferences_.
5. **Rotating the key.** Regenerate KEY 2 in Azure, paste it into the form (the stored key is never shown; a blank field keeps it), save, then regenerate KEY 1. Every save records a `connector.configured` audit event.

**Private endpoint or custom domain.** A Speech resource reached through a private endpoint (or one with a custom subdomain enabled) is not served from the regional hosts. Set _Custom endpoint_ to the resource's base URL, `https://<name>.cognitiveservices.azure.com`, and Renkei uses Azure's custom-domain paths (`/tts/…` and `/stt/…`) under it instead; the region can then be left blank. The `web` container must be able to resolve and reach that name.

**The assistant plays from one speaker, muffled, or with artefacts — but only in a voice conversation.** That is the platform, not the service: when a page opens the microphone with echo cancellation, macOS routes sound through its voice-processing path and a Bluetooth headset drops to its hands-free profile, and either can leave playback one-sided or degraded until the microphone closes. Read-aloud, which opens no microphone, is unaffected. The person turns off _Cancel echo on this device_ in the chat's speaker menu; playback is then left alone, the microphone is closed to speech while the assistant talks, and Stop is how a reply is interrupted. The choice is kept per browser.

**What leaves for Azure.** Reply text for synthesis, and the person's recorded utterance for transcription — both over TLS from the server, never from the browser. Azure's data handling for Speech is covered by its standard terms; nothing is stored by Renkei beyond the chat's own text.

## Mail the app sends

Two kinds of mail are sent by the app itself and not as any person: the
six-digit code that proves someone's email is theirs, and an invite's link.
Both go through the organization's message service, an HTTP API the app is
a client of (`apps/web/lib/message-service`). With none set up the app
sends no mail: an administrator marks an email verified on Organization ›
Access, and whoever makes an invite copies its link.

It is set up on Organization › Mail, and nothing of it is in the
environment:

1. Copy the **Key set URL** shown there (`<your address>/api/auth/jwks`)
   and register Renkei with the message service as a client whose keys
   are read from that URL, signing with RS256. The client needs leave to
   call the service's send endpoint, and the web app's host must be one
   the service's token endpoint answers.
2. Enter the **Service address** (the service's origin, e.g.
   `https://messages.example.com`; the app posts to `/api/auth/token` and
   `/api/message` under it), the **Client ID** the service gave, and a
   **From** where the sender is not the service's default. Save.
3. Press **Send test**. It says "Sent", or what the service answered.

The app makes its signing key itself at the first save. The private half
stays in the database, sealed under `TOKEN_ENCRYPTION_KEY`
(`message_signing_keys`; a key rotation re-seals it), and the public half
is what the key set URL answers. The message service must be able to
reach that URL.

Keys turn over by themselves. A key is good for ninety days; two weeks
before it ends the app makes the next and publishes it, and a day later
signs with it, so a service that caches the key set has read it by then.
An expired key leaves the key set. This happens when the app next sends
mail or an administrator opens the setup; an app that has sent nothing
for longer than that makes a key and signs with it at once, which a
service that reads the key set again on a key it does not know accepts.
**New key** makes one by hand that signs at once (for a key that may have
leaked); remove the one before it once the service has read the key set
again.

A send the service does not accept is logged
(`component=message-service`) and falls back: the person is told a code
cannot be sent, and the inviter is shown the link to pass on. The service
answers that a message was accepted, not that it arrived.

A deployment that set `MESSAGE_SERVICE_*` variables: they are no longer
read. Enter the address and client ID in Settings, and register the key
set URL with the service in place of the public key it held.

## Chat attachments (object storage)

Files people upload into the chat (`/chat`) are the one thing the
web app stores as bytes at rest, and they live in an object store behind
`packages/blob-store`, never on the app's disk. Every object is sealed
before it is written — AES-256-GCM under the file's own resource key, the
key the delegate holds for the chat or artifact it belongs to
(`docs/artifacts-design.md`, "Keys") — so the store holds ciphertext and
the account key below reads none of it. The store is chosen by
`BLOB_STORE_PROVIDER`: Azure Blob Storage (`azure`), spoken directly over
its REST API with Shared Key auth, or a directory on disk (`local`, with
`BLOB_STORE_LOCAL_DIR`) for development only:

- `AZURE_BLOB_ACCOUNT` — the storage account name
- `AZURE_BLOB_KEY` — one of the account's access keys (base64, as the
  portal shows it)
- `AZURE_BLOB_CONTAINER` — container name, default `renkei-chat`; created
  on first use if it does not exist
- `AZURE_BLOB_ENDPOINT` — optional, default
  `https://{account}.blob.core.windows.net`

Set them in `.env`: the web app reads them to accept uploads and serve
downloads (always through the app, under the caller's session — no
public or signed URLs), and `worker-agents` reads them because the chat
retention sweep (the org's **Chat retention** setting, default 365 days;
0 keeps forever) deletes attachment blobs before it deletes the rows. Unset, chat
uploads are simply off — closed, never open, like the worker keys above.

`docker-compose.yml` (dev) runs the Azurite emulator instead of a real
account, with Azurite's published development account and key; nothing in
that configuration is a secret.

An organization can also configure its own account on **Organization →
Storage** in the app (the row lives in `connector_configs`, the key sealed
like any connector secret); when one is saved and enabled it takes
precedence over these variables for that organization.

### Storage behind Azure Front Door

The storage account can sit behind the same Azure Front Door (Premium)
profile that fronts the app, so it accepts no public traffic and every
byte crosses the WAF. Nothing in Renkei changes for this beyond the
endpoint: the client builds every URL from the configured endpoint plus
the resource path, and Shared Key signing canonicalizes by account name
and path (`/{account}/{container}/{blob}`), never by host — so any
hostname that forwards the path, query and `x-ms-*`/`Authorization`
headers to the account untouched works. What has to be right is the Front
Door and WAF configuration, because the only client of that hostname is
Renkei's server, not a browser.

1. **Storage account** — Networking → Public network access _Disabled_
   (keep it enabled from selected networks while cutting over). Keep the
   account key; Renkei keeps using Shared Key.
2. **Origin group** (e.g. `renkei-storage`) on the Front Door profile:
   one origin of type _Storage (Azure Blobs)_, host
   `{account}.blob.core.windows.net`, origin host header the same, HTTPS
   only. **Enable private link** to the account, target sub-resource
   `blob`, then approve the pending connection on the storage account
   (Networking → Private endpoint connections). Health probes _off_ for
   this single-origin group: a probe against a private blob endpoint has
   nothing anonymous to hit, and a 4xx would mark the origin unhealthy.
3. **A dedicated domain and route** — never the app's route, since storage
   paths would collide with the app's URL space. A custom domain such as
   `files.<your-domain>` (or a second endpoint on the profile) with a
   route on `/*`, HTTPS only, origin path empty, **caching disabled**.
   Caching is not just pointless here (uploads are `PUT`s, downloads are
   per-session): with caching on, Front Door fetches origin content in
   chunks by adding a `Range` header to its `GET`, and `Range` is one of
   the headers in the Shared Key string-to-sign — Storage then rejects
   every read with 403 `AuthenticationFailed` while writes still pass.
4. **A second WAF policy** for that domain (e.g. `renkeistoragewaf`),
   attached through the profile's Security policy: Prevention mode, DRS
   2.1, **no Bot Manager rule set** (it classifies the server's `fetch`
   as an unknown bot and blocks it), and two custom rules: priority 1
   _Allow_ only Renkei's egress IPs (the web app's and `worker-agents`'
   outbound addresses — the platform's outbound IPs or the NAT gateway),
   priority 2 _Block_ everything else. The allow-list is the real
   protection; the managed rules are belt and braces. Two managed-rule
   effects to expect on raw binary `PUT` bodies: the WAF inspects only the
   first 128 KB of a body, and DRS can flag an unparseable body (the
   200000-group "failed to parse request body" rules). If the connection
   test or a real upload comes back 403/413, add a rule exclusion for the
   storage domain on those rule ids rather than weakening the policy.
5. **Renkei** — Organization → Storage → _Endpoint_
   `https://files.<your-domain>` (account, key and container unchanged) →
   **Test connection** → Save. The test writes, reads and deletes a probe
   through the new path, so it exercises Front Door, the private link and
   the WAF in one go. Deployments configured through the environment set
   `AZURE_BLOB_ENDPOINT` to the same value.

Cutover order: origin group with private link, approved → domain, route
and WAF policy → test from Renkei with public access still enabled →
disable public access → test again. A 403 from the test with public access
still on points at the WAF (Front Door → Monitoring → WAF logs name the
rule); a 5xx points at the origin or private link (pending approval, wrong
sub-resource, or a health probe left on). From a machine outside the
allow-list, `curl -I https://files.<your-domain>/renkei-chat/` must come
back blocked by Front Door.

**Reading a failed test.** The Storage page's Test connection names the
step that failed and who refused it:

- _Blocked before reaching Azure Blob (403 from the edge; x-azure-ref …)_
  — a Front Door WAF rule or route on that host refused the request
  before it reached the account. Look the reference up in the profile's
  WAF logs (Front Door → Monitoring → Logs, or the policy's diagnostics)
  to see the rule id; then either exclude that rule for the storage domain
  or, the usual fix, move storage to its own domain and policy as above.
  A policy in _Detection_ mode never blocks, so this answer means a
  policy in _Prevention_ mode or a route that does not reach the account
  (an endpoint shared with the app, for instance). The endpoint must be a
  route that forwards to the account.
- _Azure Blob 403 AuthenticationFailed: … string to sign …_ — the account
  answered and rejected the signature, so the request was altered on the
  way. Writes passing while reads fail means **caching is on** for the
  route: the quoted string-to-sign will show a `Range: bytes=…` line that
  Renkei never sent (Front Door's object chunking). Turn caching off on
  the route. Otherwise look for a rewritten path (an origin path on the
  route) or a stripped or added `x-ms-*` header, comparing the quoted
  string with the path Renkei sent (`/{container}/probe/{time}`
  for the test).
- _Azure Blob 403 AuthorizationFailure_ — the account's network rules
  refused the source (public access off without the private link
  approved, or the wrong sub-resource).
- A 5xx _from the edge_ — the route's origin is unhealthy or unreachable:
  a pending private-endpoint approval, or a health probe left on.
