/**
 * why: file staging is the first place Renkei deliberately holds bytes at rest
 * outside a provider or a browser, so it runs HERE, isolated, instead of
 * inside web request handlers or the shared queue workers: the same reasoning
 * that put SMB/SFTP in apps/worker-fileshares and OnBase egress in
 * apps/worker-onbase (docs/sandbox-connector-design.md).
 *
 * invariant: what this worker does for an organization is that organization's
 * own choice, made in its settings (admin → Settings → Sandbox) and read per
 * request (features.ts). What this worker CAN do is found once at boot below
 * and reported on /health. The environment names only where things are and
 * what they are called, never whether a feature is on.
 *
 * invariant: what the environment's names mean, where the reading code does
 * not say it:
 *
 *   SANDBOX_WORKER_API_KEY: required. Comma-separated bearer keys, so a
 *     rotation can overlap (like LOG_SHIP_API_KEY).
 *   DATABASE_URL: the shared Postgres. NOT in a sandbox the orchestrator
 *     made: that has no database access, and its data store calls go to
 *     the orchestrator instead (sealed-boot.ts, which runs before this
 *     file is loaded).
 *   SANDBOX_BROWSER_EXECUTABLE: optional; by default playwright-core
 *     resolves its own installed headless shell.
 *   SANDBOX_MERMAID_BUNDLE: optional; by default the bundle this package
 *     depends on. Charts are drawn in a Chromium of their own with no
 *     network at all. Without a bundle, charts are a capability this
 *     worker lacks, and /health says so.
 *   SANDBOX_WORKSPACES_DIR: its own volume, apart from the staged-file
 *     disk. The process should run as root so each caller's commands can
 *     be dropped to their own uid (docker/sandbox-entrypoint.sh does
 *     that); without root it still works, unisolated, and says so below.
 *     Root that cannot drop a command runs nobody's: the capability is
 *     reported missing rather than every caller run as root.
 *   SANDBOX_ENV_SECRETS_KEY: seals workspace environment secrets; falls
 *     back to TOKEN_ENCRYPTION_KEY, and without either the env verbs are
 *     closed.
 *   SANDBOX_DOCKER_HOST: `unix:///var/run/docker.sock` (the default) or
 *     `tcp://host:port` for a socket proxy in front of it. An engine that
 *     does not answer at boot makes services a capability this worker
 *     lacks.
 *   SANDBOX_CONTAINER_ID: this worker's own container, for joining the
 *     services network. Unset and not a container (a developer's
 *     checkout), services are reached at their bridge address directly.
 *   SANDBOX_PYTHON: by default the image's own environment with the data
 *     libraries (/opt/sandbox-python), else the `python3` on the PATH.
 *     A run is started with NO network: `unshare --net` as root
 *     (CAP_SYS_ADMIN), else a user namespace of the caller's own
 *     (`unshare -Un`, unprivileged user namespaces). Where neither works
 *     a run would have this container's network, and is served only to
 *     an organization whose settings accept that (every result and the
 *     tool's description then say so), because the tool promises the
 *     model there is no network.
 *   SANDBOX_RUNS_DIR: no volume, since nothing there outlives its run.
 *   SANDBOX_ORCHESTRATED: `1` when the sandbox orchestrator made this
 *     worker's machine for one scope (it sets this, with a bearer key of
 *     the sandbox's own): the worker does not register as a shared
 *     instance, and its code space services run on a container engine
 *     INSIDE the sandbox (Podman's Docker-compatible socket, started by
 *     the image's entrypoint, which points SANDBOX_DOCKER_HOST at it),
 *     never the host's. Such a sandbox is created with its own key, its
 *     id and SANDBOX_ORCHESTRATOR_CALLBACK_URL and nothing else: the
 *     rest of this contract reaches it sealed (sealed-boot.ts).
 *   SANDBOX_RUN_AS_WORKER: read by the image's entrypoint, not here.
 *     `true` starts this process as the unprivileged `worker` account
 *     (no uid isolation for anyone's commands) for a deployment where no
 *     organization will ever have workspaces or scripts on.
 */

import { checkDataStore, closeDataStore } from '@renkei/db';
import { advertisedAddress, instanceId, startInstanceHeartbeat } from './instance-registry';
import { Inflight, describeInflight, inflightFile, takePreviousInflight } from './inflight';
import { ensureDataRoot, getDataRoot } from './disk';
import { createBrowserStateStore } from './browser-state';
import { createSecretKeyStore } from './secret-key-store';
import {
  canIsolateByUid,
  configureExecDomain,
  ensureWorkspacesRoot,
  verifyNetworkIsolation,
  verifyUidIsolation,
  setDebugEnabled,
} from './workspaces';
import { envSecretsEnabled } from './env-secrets';
import { ScriptRunner, probePython, resolvePython } from './scripts';
import { probeLanguageServers } from './lsp-sessions';
import { createSandboxServer, orgMaxFileBytes } from './server';
import { DockerClient, parseDockerHost } from './docker';
import { ServiceManager } from './services';
import { PreviewManager } from './previews';
import { parsePreviewPortRange } from '@renkei/connector-sandbox';
import { BrowserSessions } from './browser';
import { assertPublicHttpsUrl } from '@renkei/connector-sandbox';
import { CRAWL_STALE_MS, Crawler } from './crawler';
import { createCrawlStore } from './crawl-store';
import { envSecretsKey } from './env-secrets';
import { ChartRenderer } from './charts';
import { SecretVault } from './secret-vault';
import { createSecretResolver } from './secrets';
import { logger, attachPersistentLogging } from './logger';
import { configuredDirectory } from './configured-path';
import type { SandboxCapabilities } from './features';
import {
  DEFAULT_ORG_SETTINGS,
  getKeyDomain,
  getOrgSettings,
  watchLogLevel,
} from '@renkei/settings';

/**
 * why: inside the 30s stop grace docker-compose.yaml gives this container,
 * with room for the drain's own wait and the browser's close.
 */
const SHUTDOWN_DEADLINE_MS = 25_000;

function fatal(message: string): never {
  console.error(`FATAL [worker-sandbox]: ${JSON.stringify(message)}`);
  process.exit(1);
}

/**
 * why: this worker's own container is the one to put on the services network,
 * so every space's commands (which run in it) can reach a service by address.
 *
 * vendor: Docker sets the hostname to the container id unless told otherwise,
 * so the hostname is tried when SANDBOX_CONTAINER_ID is not set (compose can
 * name the container), checked against the engine.
 *
 * invariant: null when neither is a container the engine knows: a developer
 * running the worker on the host, where a bridge address is reachable
 * directly.
 */
async function ownContainer(engine: DockerClient): Promise<string | null> {
  const candidates = [process.env.SANDBOX_CONTAINER_ID, process.env.HOSTNAME]
    .map((value) => (value ?? '').trim())
    .filter(Boolean);
  for (const candidate of candidates) {
    try {
      const found = await engine.inspectContainer(candidate, '');
      if (found) return found.id;
    } catch {
      // why: the engine is checked properly by prepare(); here a miss is a
      // miss.
    }
  }
  return null;
}

/**
 * invariant: the least address space a Python run can start in; a smaller
 * setting is raised to this.
 */
const SCRIPT_MIN_MEMORY_BYTES = 64 * 1_048_576;

const SETTINGS_POLL_MS = 30_000;

/**
 * why: read now and every SETTINGS_POLL_MS, the way watchLogLevel keeps the
 * log level. A database blip skips a tick rather than flipping the switch.
 */
function watchWorkspaceDebug(): void {
  const apply = async () => {
    const settings = await getOrgSettings();
    if (settings.ok) setDebugEnabled(settings.val.sandboxWorkspacesDebug);
  };
  void apply().catch(() => undefined);
  const timer = setInterval(() => void apply().catch(() => undefined), SETTINGS_POLL_MS);
  timer.unref?.();
}

async function main(): Promise<void> {
  await attachPersistentLogging();
  // why: every adapter starts at info, which holds only for the few seconds
  // before the database is reachable; once it is, the org `logLevel` dial
  // (packages/settings) governs, polled and reapplied here so a saved change
  // takes effect without restarting this process.
  watchLogLevel(logger);
  watchWorkspaceDebug();

  // why: a rejection nobody awaited must not take the whole worker, and every
  // browser session and unlocked secret, down with it; it is logged and the
  // worker carries on. A genuinely uncaught exception still exits (the process
  // may be in no state to continue), but says so first, so a restart is
  // explained.
  process.on('unhandledRejection', (reason) => {
    logger.error('a promise rejected with nothing awaiting it; the worker goes on: {error}', {
      component: 'worker-sandbox/process',
      error: reason instanceof Error ? (reason.stack ?? reason.message) : String(reason),
    });
  });
  process.on('uncaughtException', (error) => {
    logger.error('an exception escaped every handler; the worker exits: {error}', {
      component: 'worker-sandbox/process',
      error: error.stack ?? error.message,
    });
    void logger.flush().finally(() => process.exit(1));
  });

  const apiKeys = (process.env.SANDBOX_WORKER_API_KEY ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean);
  if (apiKeys.length === 0) {
    fatal('SANDBOX_WORKER_API_KEY is required (comma-separated bearer keys)');
  }

  const ready = checkDataStore();
  if (!ready.ok) fatal(`database unavailable: ${ready.err.message ?? ready.err.type}`);

  // invariant: set by the sandbox orchestrator on a worker it made for ONE
  // scope (a person, an agent, a space): no shared-instance registration.
  const orchestrated = process.env.SANDBOX_ORCHESTRATED === '1';

  await ensureDataRoot();

  // security: nothing this process creates from here on is readable by the
  // uids a caller's commands run as: a staged file, a log, a lock.
  process.umask(0o077);

  // invariant: capabilities are what this worker can do, found once here and
  // reported on /health. Which organization gets which feature is a separate
  // question, answered per request from that organization's settings
  // (features.ts); nothing here is a switch.
  const problems: SandboxCapabilities['problems'] = {};
  let uidIsolation: SandboxCapabilities['uidIsolation'] = 'unisolated';
  // security: a caller's command is run as the worker user (a developer's
  // machine), or dropped from root to the caller's own uid. Root that CANNOT
  // drop never runs anyone's command: that would run every caller's commands
  // as root.
  let commandsPossible = true;
  if (!canIsolateByUid()) {
    logger.warn(
      'this process is not root: a workspace command or a script runs as the worker user with NO per-caller isolation — fine for one developer, wrong for a shared deployment',
      { component: 'worker-sandbox/workspaces' }
    );
  } else {
    const problem = await verifyUidIsolation();
    if (problem) {
      commandsPossible = false;
      const why =
        `this process is root, but a command cannot be dropped to a caller's uid: ${problem}. ` +
        'The sandbox image (docker/Dockerfile, target sandbox) supplies setpriv from util-linux, and the container needs CAP_SETUID, CAP_SETGID and CAP_SETPCAP (Docker grants them by default).';
      problems.workspaces = why;
      problems.scripts = why;
      logger.error('workspaces and scripts are unavailable on this deployment: {problem}', {
        component: 'worker-sandbox/workspaces',
        problem: why,
      });
    } else {
      uidIsolation = 'per_caller';
    }
  }
  await ensureWorkspacesRoot();
  if (!envSecretsEnabled()) {
    logger.warn(
      'no SANDBOX_ENV_SECRETS_KEY or TOKEN_ENCRYPTION_KEY: workspace environment secrets are closed',
      { component: 'worker-sandbox/workspaces' }
    );
  }
  // why: the image installs the language servers (docker/Dockerfile, target
  // sandbox); a developer's machine has whichever are on the PATH. Said once,
  // so an operator can see what a "no server for this language" in the pane
  // means.
  const servers = await probeLanguageServers();
  logger.info('the code pane can use these language servers here: {servers}', {
    component: 'worker-sandbox/lsp',
    servers: servers.length ? servers.join(', ') : 'none',
  });

  // why: services are available when the engine answers now: a socket that is
  // not mounted would otherwise show up as a failed start on the first service
  // anyone asks for. A deployment without an engine is the common case, so a
  // missing one is a capability the health answer lacks, not a failed boot.
  let services: ServiceManager | null = null;
  if (!commandsPossible) {
    problems.services = 'commands cannot be run for a caller here (see workspaces)';
  } else {
    let engine: DockerClient;
    try {
      engine = new DockerClient(parseDockerHost(process.env.SANDBOX_DOCKER_HOST));
    } catch (error) {
      fatal(error instanceof Error ? error.message : String(error));
    }
    try {
      const selfContainer = await ownContainer(engine);
      const manager = new ServiceManager({
        engine,
        network: (process.env.SANDBOX_SERVICES_NETWORK ?? '').trim() || 'renkei-sandbox-services',
        selfContainer,
        // invariant: each service container's ceilings are the organization's
        // settings (admin → Settings → Sandbox), read as the container is
        // created.
        limits: async () => {
          const settings = await getOrgSettings();
          const org = settings.ok ? settings.val : DEFAULT_ORG_SETTINGS;
          return { memoryBytes: org.sandboxServiceMemoryBytes, pidsLimit: org.sandboxServicePids };
        },
      });
      const version = await manager.prepare();
      logger.info(
        'services available: Docker engine {version} (API {apiVersion}), this worker {placement}',
        {
          component: 'worker-sandbox/services',
          version: version.version,
          apiVersion: version.apiVersion,
          placement: selfContainer
            ? `is container ${selfContainer}`
            : 'is not a container (services reached by bridge address)',
        }
      );
      services = manager;
    } catch (error) {
      problems.services =
        `the container engine could not be prepared: ${error instanceof Error ? error.message : String(error)}. ` +
        (orchestrated
          ? // invariant: one scope's own sandbox runs its services INSIDE itself: an
            // engine of its own (Podman, started by the image's entrypoint),
            // never the host's.
            'This sandbox runs services on an engine of its own (Podman, started by the image’s entrypoint); on a microVM it starts as it is, in a local Docker container it needs “Run sandboxes privileged” in the organization’s sandbox setup.'
          : 'Mount the engine socket into this container through a socket proxy (docker-compose.yaml, worker-sandbox) or point SANDBOX_DOCKER_HOST at one.');
      logger.info('services are unavailable on this deployment: {problem}', {
        component: 'worker-sandbox/services',
        problem: problems.services,
      });
    }
  }

  // why: the interpreter and its libraries are checked now, so a missing one
  // is known here rather than as a traceback on the first script anyone runs;
  // and whether a run can be started without a network is found now, once.
  // Whether an organization may run scripts on this container's network when
  // it cannot is that organization's own switch, asked per request
  // (features.ts).
  let scripts: ScriptRunner | null = null;
  const isolation = await verifyNetworkIsolation();
  if (commandsPossible) {
    let python: string | null;
    try {
      python = await resolvePython(process.env.SANDBOX_PYTHON);
    } catch (error) {
      fatal(error instanceof Error ? error.message : String(error));
    }
    const probed = python ? await probePython(python) : null;
    if (!python || !probed) {
      problems.scripts = python
        ? `${python} does not run; point SANDBOX_PYTHON at a working interpreter`
        : 'no Python interpreter was found: the sandbox image (docker/Dockerfile, target sandbox) installs one at /opt/sandbox-python, or point SANDBOX_PYTHON at one';
      logger.info('scripts are unavailable on this deployment: {problem}', {
        component: 'worker-sandbox/scripts',
        problem: problems.scripts,
      });
    } else {
      // invariant: a run's address space is the organization's setting, read
      // as the run starts; never below what Python needs to start.
      const scriptMemory = async () => {
        const settings = await getOrgSettings();
        const org = settings.ok ? settings.val : DEFAULT_ORG_SETTINGS;
        return Math.max(SCRIPT_MIN_MEMORY_BYTES, org.sandboxScriptMemoryBytes);
      };
      const runner = new ScriptRunner({
        runsRoot: configuredDirectory('SANDBOX_RUNS_DIR', '/runs'),
        python,
        networkIsolation: isolation.mode,
        memoryBytes: scriptMemory,
        maxFileBytes: orgMaxFileBytes,
      });
      const removed = await runner.prepare();
      scripts = runner;
      if (isolation.mode === null) {
        // why: said once, here, so an operator reading the boot log sees the
        // cause and the remedy. Such a run is served only to an organization
        // that has allowed scripts on this container's network, and every
        // result and the tool's description say so.
        problems.scripts = `no run can be started without a network (${isolation.problems.join('; ')}): served only to an organization that allows scripts on this container's network — give the container CAP_SYS_ADMIN or allow unprivileged user namespaces (docker-compose.yaml, worker-sandbox) to isolate them instead`;
        logger.warn('scripts run with no network isolation here: {problem}', {
          component: 'worker-sandbox/scripts',
          problem: problems.scripts,
        });
      }
      if (probed.missing.length) {
        // why: the tool tells the model what it may import (the list in
        // @renkei/connector-sandbox); an interpreter without some of it
        // answers those scripts with a traceback. Said here, once, so the
        // operator knows the image is stale or SANDBOX_PYTHON points at the
        // wrong interpreter.
        logger.warn(
          '{python} lacks {missing}; a script importing one of them fails with a traceback',
          {
            component: 'worker-sandbox/scripts',
            python,
            missing: probed.missing.join(', '),
          }
        );
      }
      logger.info(
        'scripts available: {python} {version} with {libraries}; network {network}; memory {memory} bytes per run{removed}',
        {
          component: 'worker-sandbox/scripts',
          python,
          version: probed.version,
          libraries: probed.libraries.length ? probed.libraries.join(', ') : 'no libraries',
          network:
            isolation.mode === 'netns'
              ? 'none per run (network namespace, as root)'
              : isolation.mode === 'userns'
                ? 'none per run (user namespace, as the caller)'
                : 'the container’s, for organizations that allow it (NOT ISOLATED)',
          memory: await scriptMemory(),
          removed: removed
            ? `; ${removed} stale run director${removed === 1 ? 'y' : 'ies'} removed`
            : '',
        }
      );
    }
  }

  const port = Number(process.env.SANDBOX_WORKER_PORT ?? '8092');
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    fatal(`SANDBOX_WORKER_PORT is not a usable port: ${process.env.SANDBOX_WORKER_PORT}`);
  }

  // why: the browser launches lazily on the first navigate, so having it costs
  // nothing until an organization with it on actually opens a page. The secret
  // vault holds a browser secret's key between an unlock and its expiry: on
  // the shared data disk, sealed, so every replica can type it and a restart
  // does not lock it; in this process's memory when there is no key to seal
  // with.
  //
  // invariant: sealing keys and exec uids derive from the key domain: the id
  // of the organization this deployment had while multi-tenant, so what is
  // already on the data disk still opens and still belongs to its owner.
  const keyDomain = await getKeyDomain();
  configureExecDomain(keyDomain);
  const secretKeys = createSecretKeyStore(getDataRoot(), keyDomain);
  if (!secretKeys) {
    logger.warn(
      'unlocked browser secrets live in this process only (no SANDBOX_ENV_SECRETS_KEY or TOKEN_ENCRYPTION_KEY to seal them on disk): another replica, or this one after a restart, sees them locked',
      { component: 'worker-sandbox/secrets' }
    );
  }
  const vault = new SecretVault({ store: secretKeys });
  // why: sessions are kept on the data disk between calls so a replica that
  // did not open one can carry it on; sealed, so only with a key.
  const state = createBrowserStateStore(getDataRoot(), keyDomain);
  if (!state) {
    logger.warn(
      'browser sessions live in this process only (no SANDBOX_ENV_SECRETS_KEY or TOKEN_ENCRYPTION_KEY to seal them on disk): a call that lands on another replica, or after a restart, starts over',
      { component: 'worker-sandbox/browser' }
    );
  }
  const browser = new BrowserSessions({
    secrets: createSecretResolver(vault),
    state,
  });

  // why: crawls run in the background in contexts of the same browser; their
  // pages are stored sealed, so only with a key. Crawls a stopped worker left
  // mid-way are released for a resume, and expired ones swept.
  const crawlKey = envSecretsKey();
  const crawlStore = crawlKey ? createCrawlStore(crawlKey, keyDomain) : null;
  const crawler = crawlStore
    ? new Crawler({
        store: crawlStore,
        openContext: () => browser.newCrawlContext(),
        guard: async (url) => {
          await assertPublicHttpsUrl(url);
        },
      })
    : null;
  if (crawlStore) {
    const sweepCrawls = async () => {
      await crawlStore.releaseStale(new Date(Date.now() - CRAWL_STALE_MS));
      await crawlStore.sweepExpired(new Date());
    };
    const sweepSafely = () =>
      sweepCrawls().catch((error: unknown) => {
        logger.warn('the crawl sweep failed; expired crawls wait for the next pass: {error}', {
          component: 'worker-sandbox/crawler',
          error: error instanceof Error ? error.message : String(error),
        });
      });
    void sweepSafely();
    setInterval(() => void sweepSafely(), 60_000).unref();
  } else {
    logger.warn(
      'web crawls are unavailable (no SANDBOX_ENV_SECRETS_KEY or TOKEN_ENCRYPTION_KEY to seal crawled pages)',
      { component: 'worker-sandbox/crawler' }
    );
  }

  // security: charts render in a Chromium of their own, launched on the first
  // chart and closed when idle, with no network at all, unlike the browser.
  let charts: ChartRenderer | null = new ChartRenderer();
  if (!charts.mermaidBundle) {
    charts = null;
    problems.charts =
      'the Mermaid bundle was not found: install this package’s dependencies (mermaid) or point SANDBOX_MERMAID_BUNDLE at mermaid.min.js';
    logger.info('charts are unavailable on this deployment: {problem}', {
      component: 'worker-sandbox/charts',
      problem: problems.charts,
    });
  }

  // why: the previews are made here so the shutdown below can end every one of
  // them before exiting.
  //
  // security: their ports come from the system's pool (SANDBOX_PREVIEW_PORTS,
  // as `low-high`, 10000-10050 unless set), never from the preview's choice.
  const portRange = parsePreviewPortRange(process.env.SANDBOX_PREVIEW_PORTS);
  if (!portRange.ok) fatal(portRange.message);
  const previews = new PreviewManager({ portRange: portRange.range });
  logger.info('previews listen on ports {min}-{max}, so {count} can run at once', {
    component: 'worker-sandbox/previews',
    min: portRange.range.min,
    max: portRange.range.max,
    count: portRange.range.max - portRange.range.min + 1,
  });
  // why: what the last run of this instance was doing when it ended, if it
  // ended without a word (killed for memory, a crash in native code), is said
  // once, here, since that run could not say it.
  const noteFile = inflightFile(getDataRoot(), instanceId());
  const unfinished = takePreviousInflight(noteFile);
  if (unfinished.length > 0) {
    logger.warn(
      'the last run of sandbox instance {instance} ended without saying why, while {count} request(s) were under way: {requests}; one of them is the likely cause',
      {
        component: 'worker-sandbox/process',
        instance: instanceId(),
        count: unfinished.length,
        requests: unfinished.map(describeInflight).join(' | '),
      }
    );
  }
  const inflight = new Inflight(noteFile);

  const server = createSandboxServer({
    apiKeys,
    orchestrated,
    browser,
    previews,
    crawler,
    crawlStore,
    vault,
    charts,
    workspaces: commandsPossible,
    services,
    scripts,
    scriptsNetworkIsolation: isolation.mode,
    uidIsolation,
    capabilityProblems: problems,
    inflight,
  });
  let heartbeat: { stop: () => void } | null = null;
  server.listen(port, '0.0.0.0', () => {
    // invariant: the heartbeat is what makes the app send this instance its
    // callers. Not when the orchestrator made this sandbox for one scope: it
    // is found through the orchestrator, and must never be assigned anyone
    // else.
    if (!orchestrated) {
      heartbeat = startInstanceHeartbeat({ id: instanceId(), address: advertisedAddress(port) });
    }
    logger.info(
      'started {application} {version} on port {port} — can do: browser, charts {charts}, workspaces {workspaces}, services {services}, scripts {scripts}; each organization turns its own on in Settings',
      {
        component: 'worker-sandbox/server',
        port,
        charts: charts ? 'yes' : 'no',
        workspaces: commandsPossible
          ? uidIsolation === 'per_caller'
            ? 'yes, per-caller uids'
            : 'yes, UNISOLATED'
          : 'no',
        services: services ? 'yes' : 'no',
        scripts: scripts
          ? `yes${uidIsolation === 'per_caller' ? ', per-caller uids' : ', UNISOLATED by uid'}${isolation.mode ? '' : ', WITHOUT network isolation'}`
          : 'no',
      }
    );
  });

  // invariant: stopping, in order: turn new requests away and kill the
  // commands in flight; wait for those answers to go out; then the browser,
  // the charts, the vault, the logs, the database. A second signal changes
  // nothing.
  //
  // why: a killed command's caller gets an `interrupted` answer rather than a
  // dropped socket (server.drain, workspaces.interruptRunningProcesses), so a
  // `code_run` whose sandbox restarted reads as exactly that in the chat, and
  // the model runs it again. If the whole of it has not finished inside
  // SHUTDOWN_DEADLINE_MS the process exits anyway: the container's stop
  // timeout would do the same, less tidily.
  let stopping = false;
  const shutdown = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    logger.info('{signal} received; draining requests and stopping what is running', {
      component: 'worker-sandbox/server',
      signal,
    });
    const deadline = setTimeout(() => {
      console.error(
        `[worker-sandbox] shutdown did not finish in ${SHUTDOWN_DEADLINE_MS}ms; exiting`
      );
      process.exit(1);
    }, SHUTDOWN_DEADLINE_MS);
    deadline.unref();
    void (async () => {
      // why: the row stays: a restart is back before its callers are moved,
      // and an instance gone for good is noticed by its heartbeat going stale.
      heartbeat?.stop();
      await server.drain();
      // why: stopped on purpose, so nothing was left under way that needs
      // explaining.
      inflight.clear();
      const stoppedPreviews = await previews.stopAll();
      if (stoppedPreviews) {
        logger.info('shutdown stopped {count} running preview(s)', {
          component: 'worker-sandbox/previews',
          count: stoppedPreviews,
        });
      }
      await browser?.shutdown();
      await charts?.shutdown();
      vault.close();
      logger.info(
        'stopped: the server drained and the browser, chart renderer and previews were closed',
        {
          component: 'worker-sandbox/server',
        }
      );
      await logger.flush();
      await closeDataStore();
      process.exit(0);
    })().catch((error: unknown) => {
      console.error('[worker-sandbox] shutdown failed:', error);
      process.exit(1);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

void main();
