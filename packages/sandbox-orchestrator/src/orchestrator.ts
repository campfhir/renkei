/**
 * invariant: a sandbox's life (docs/sandbox-orchestrator-design.md). It
 * is made the first time a call is made for its scope (`ensure`),
 * suspended when nothing has called it for a while, resumed on the next
 * call, and evicted once it has been idle for a day (`sweep`). Where
 * archives are kept, an eviction frees the machine, never the work: what
 * the sandbox holds is archived to the blob store, the machine is only
 * removed once the archive is written, and the next call for the scope
 * makes a new machine and unpacks the archive there before anyone is
 * served. The provider (provider.ts) does the making, the `sandboxes`
 * table is the record, and this is the only thing that decides.
 *
 * why: several orchestrators may run at once, and one may die half way
 * through anything. So:
 *
 *  - every change of state is a compare-and-set on the row
 *    (`sandboxes.transition`): whoever moves it does the work, everyone
 *    else waits for the row to say it is done;
 *  - a scope has at most one sandbox that is not deleted (the table's
 *    partial unique index), so two first calls make one sandbox;
 *  - a row left in a transitional state for longer than any transition
 *    takes is put right by the sweep from what the provider says;
 *  - a machine the provider has whose row is gone is removed by the
 *    sweep, found by the id it is labelled with.
 *
 * why: a row is trusted for a short while (`verifyAfterMs`). Past that,
 * or when a caller says its last call did not connect, the provider is
 * asked before the row is believed, which is how a sandbox the platform
 * suspended or removed by itself is noticed.
 */

import { randomUUID, timingSafeEqual } from 'node:crypto';
import { sealSandboxEnv } from '@renkei/connector-sandbox';
import type { SandboxRecord, SandboxState, SandboxStore } from '@renkei/db';
import {
  DEFAULT_ARCHIVE_RETENTION_MS,
  archiveBlobKey,
  httpArchiveTransfer,
  type ArchiveOptions,
  type ArchiveTransfer,
} from './archive';
import { sandboxApiKey } from './keys';
import {
  SANDBOX_WORKER_PORT,
  type ProviderSandbox,
  type SandboxProvider,
  type SandboxSpec,
} from './provider';
import { isRouteKey, sandboxKindOf } from './scope';
import { sandboxWorkerEnv } from './trial';

export interface OrchestratorLogger {
  info(message: string, attributes?: Record<string, unknown>): void;
  warn(message: string, attributes?: Record<string, unknown>): void;
  error(message: string, attributes?: Record<string, unknown>): void;
}

export interface OrchestratorOptions {
  provider: SandboxProvider;
  store: () => SandboxStore;
  /** security: the deployment's sandbox key; each sandbox's own is derived from it (keys.ts). */
  masterKey: string;
  /**
   * security: the worker's secrets. Never put in a sandbox's environment:
   * a worker asks for them at boot and is answered them sealed under its
   * own key (`sealedEnvironment`).
   */
  env: Record<string, string>;
  /**
   * invariant: where a sandbox reaches this orchestrator, for its sealed
   * environment and for the data store calls it makes instead of holding
   * a database connection. Told to each sandbox as it is made.
   */
  callbackUrl?: string | null;
  logger: OrchestratorLogger;
  /** invariant: without it an eviction removes the sandbox and what it held. */
  archives?: ArchiveOptions;
  /** invariant: how long after a failed eviction the same sandbox is tried again. */
  evictRetryMs?: number;
  /**
   * invariant: the release this orchestrator is (its commit), written on
   * each sandbox it makes. Where archives are kept, a sandbox another
   * release made is evicted once it is idle instead of being suspended, so
   * the scope's next call gets one made from this release, with this
   * release's environment. Absent, sandboxes are told apart by nothing
   * and none is evicted for its release.
   */
  build?: string | null;
  idleSuspendMs?: number;
  idleDeleteMs?: number;
  /** invariant: how long a sandbox gets to answer after it is made or resumed. */
  readyTimeoutMs?: number;
  /** invariant: a transition older than this is taken for abandoned. */
  staleTransitionMs?: number;
  /** invariant: how long a `running` row is believed without asking the provider. */
  verifyAfterMs?: number;
  keepDeletedMs?: number;
  /** invariant: per rule of the sweep, not per sweep. */
  sweepBatch?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  newId?: () => string;
  /** invariant: the worker's `/health` body, or null while it does not answer. */
  probe?: (address: string, headers: Record<string, string>) => Promise<unknown | null>;
}

export const DEFAULT_IDLE_SUSPEND_MS = 15 * 60_000;
export const DEFAULT_IDLE_DELETE_MS = 24 * 60 * 60_000;
const DEFAULT_READY_TIMEOUT_MS = 120_000;
const DEFAULT_STALE_TRANSITION_MS = 10 * 60_000;
const DEFAULT_VERIFY_AFTER_MS = 30_000;
const DEFAULT_KEEP_DELETED_MS = 7 * 24 * 60 * 60_000;
const DEFAULT_SWEEP_BATCH = 100;
const DEFAULT_EVICT_RETRY_MS = 15 * 60_000;
/** why: a long transfer says this often that it is still at it, so nobody takes it for abandoned. */
const KEEP_ALIVE_MS = 60_000;
/** why: the people one sandbox may serve are a shared space's members; this leaves room. */
const MAX_SUBJECTS = 500;
const POLL_MS = 500;
const PROBE_TIMEOUT_MS = 2_000;
const COMPONENT = 'sandbox-orchestrator';

export type OrchestratorErrorType =
  /** invariant: the key does not name a scope. */
  | 'bad_request'
  /** invariant: the sandbox is being made or resumed and did not answer in time; try again. */
  | 'starting'
  /** invariant: the provider refused or failed. */
  | 'provider';

export class OrchestratorError extends Error {
  constructor(
    readonly type: OrchestratorErrorType,
    message: string
  ) {
    super(message);
    this.name = 'OrchestratorError';
  }
}

export interface SandboxEndpoint {
  sandboxId: string;
  url: string;
  key: string;
  /**
   * invariant: what a call to the sandbox carries to be let in, the key as
   * the bearer and in `x-sandbox-key`. Where the provider puts an ingress
   * of its own in front (Entra, on Azure), that ingress's token is the
   * `authorization` instead and the key rides `x-sandbox-key` alone.
   */
  headers: Record<string, string>;
}

export interface SweepReport {
  suspended: number;
  /** invariant: sandboxes evicted, their machines removed (after an archive, where archives are kept). */
  removed: number;
  /** invariant: how many of `removed` were another release's, not a day idle. */
  outdated: number;
  /** invariant: how many of `removed` wrote an archive first. */
  archived: number;
  /** invariant: archives nobody came back for, dropped. */
  archivesExpired: number;
  /** invariant: abandoned transitions put right. */
  recovered: number;
  /** invariant: machines with no row, removed. */
  orphans: number;
  purged: number;
  failures: number;
}

async function defaultProbe(
  address: string,
  headers: Record<string, string>
): Promise<unknown | null> {
  try {
    const response = await fetch(`${address}/health`, {
      headers,
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const TRANSITIONAL: SandboxState[] = [
  'provisioning',
  'resuming',
  'suspending',
  'archiving',
  'deleting',
];

export class Orchestrator {
  private readonly provider: SandboxProvider;
  private readonly store: () => SandboxStore;
  private readonly logger: OrchestratorLogger;
  private readonly idleSuspendMs: number;
  private readonly idleDeleteMs: number;
  private readonly readyTimeoutMs: number;
  private readonly staleTransitionMs: number;
  private readonly verifyAfterMs: number;
  private readonly keepDeletedMs: number;
  private readonly sweepBatch: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly newId: () => string;
  private readonly probe: (
    address: string,
    headers: Record<string, string>
  ) => Promise<unknown | null>;
  private readonly archives: ArchiveOptions | null;
  private readonly transfer: ArchiveTransfer;
  private readonly archiveRetentionMs: () => Promise<number | null>;
  private readonly evictRetryMs: number;
  private readonly build: string | null;
  /** invariant: one `ensure` at a time per scope in this process; the row settles it between processes. */
  private readonly inflight = new Map<string, Promise<SandboxEndpoint>>();
  private lastHealth: unknown | null = null;

  constructor(private readonly options: OrchestratorOptions) {
    this.provider = options.provider;
    this.store = options.store;
    this.logger = options.logger;
    this.idleSuspendMs = options.idleSuspendMs ?? DEFAULT_IDLE_SUSPEND_MS;
    this.idleDeleteMs = options.idleDeleteMs ?? DEFAULT_IDLE_DELETE_MS;
    this.readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
    this.staleTransitionMs = options.staleTransitionMs ?? DEFAULT_STALE_TRANSITION_MS;
    this.verifyAfterMs = options.verifyAfterMs ?? DEFAULT_VERIFY_AFTER_MS;
    this.keepDeletedMs = options.keepDeletedMs ?? DEFAULT_KEEP_DELETED_MS;
    this.sweepBatch = options.sweepBatch ?? DEFAULT_SWEEP_BATCH;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.newId = options.newId ?? randomUUID;
    this.probe = options.probe ?? defaultProbe;
    this.archives = options.archives ?? null;
    this.build = options.build?.trim() || null;
    this.transfer = options.archives?.transfer ?? httpArchiveTransfer;
    const retention = options.archives?.retentionMs ?? DEFAULT_ARCHIVE_RETENTION_MS;
    this.archiveRetentionMs =
      typeof retention === 'number' ? () => Promise.resolve(retention) : retention;
    // invariant: never longer than the time between the two idle rules. A
    // sandbox suspended for being idle must be due the moment its day is up.
    this.evictRetryMs = Math.min(
      options.evictRetryMs ?? DEFAULT_EVICT_RETRY_MS,
      Math.max(0, this.idleDeleteMs - this.idleSuspendMs)
    );
  }

  /** invariant: what the last sandbox to come up said on `/health`, its capabilities, for the callers' feature checks. */
  health(): unknown | null {
    return this.lastHealth;
  }

  private at(): Date {
    return new Date(this.now());
  }

  private attrs(row: SandboxRecord): Record<string, unknown> {
    return {
      component: COMPONENT,
      sandbox: row.id,
      scope: row.routeKey,
      kind: row.kind,
      provider: row.provider,
    };
  }

  private async providerHeaders(): Promise<Record<string, string>> {
    try {
      return (await this.provider.callerHeaders?.()) ?? {};
    } catch (error) {
      throw new OrchestratorError(
        'provider',
        `the provider gave no credential for calling a sandbox: ${messageOf(error)}`
      );
    }
  }

  private async endpointOf(row: SandboxRecord, address: string): Promise<SandboxEndpoint> {
    const key = sandboxApiKey(this.options.masterKey, row.id);
    return {
      sandboxId: row.id,
      url: address,
      key,
      headers: {
        authorization: `Bearer ${key}`,
        'x-sandbox-key': key,
        ...(await this.providerHeaders()),
      },
    };
  }

  async endpointFor(row: SandboxRecord): Promise<SandboxEndpoint | null> {
    return row.state === 'running' && row.address ? this.endpointOf(row, row.address) : null;
  }

  private specOf(row: SandboxRecord): SandboxSpec {
    return {
      sandboxId: row.id,
      kind: row.kind,
      // security: no secret but the sandbox's own key, and nothing of the
      // database. The rest is asked for, sealed, once the worker is up.
      env: sandboxWorkerEnv(this.options.masterKey, row.id, this.options.callbackUrl),
      idleSuspendSeconds: Math.round(this.idleSuspendMs / 1000),
    };
  }

  /**
   * security: the sandbox must exist and not be deleted, and the key must
   * be the one derived for that id. An id alone opens nothing.
   */
  async authenticate(sandboxId: string, presentedKey: string): Promise<SandboxRecord | null> {
    const expected = Buffer.from(sandboxApiKey(this.options.masterKey, sandboxId));
    const presented = Buffer.from(presentedKey);
    if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return null;
    const row = await this.store().get(sandboxId);
    return row && row.state !== 'deleted' ? row : null;
  }

  /**
   * security: sealed under that sandbox's own key and bound to its id, so
   * only it can open the answer.
   */
  sealedEnvironment(sandboxId: string): string {
    return sealSandboxEnv(
      sandboxApiKey(this.options.masterKey, sandboxId),
      sandboxId,
      this.options.env
    );
  }

  /**
   * invariant: `verify` asks the provider even where the row was checked
   * lately, for a caller whose last call did not connect.
   */
  async ensure(
    routeKey: string,
    options: { verify?: boolean; subject?: string | null } = {}
  ): Promise<SandboxEndpoint> {
    if (!isRouteKey(routeKey)) {
      throw new OrchestratorError('bad_request', 'not a sandbox scope');
    }
    if (options.subject != null && !isRouteKey(options.subject)) {
      throw new OrchestratorError('bad_request', 'not a subject a sandbox can serve');
    }
    let running = this.inflight.get(routeKey);
    if (!running) {
      running = this.ensureOnce(routeKey, options.verify === true).finally(() => {
        this.inflight.delete(routeKey);
      });
      this.inflight.set(routeKey, running);
    }
    const endpoint = await running;
    // security: the caller (the web app, which has already checked that
    // person may work in this scope) names whom the call is for, and from
    // here on the sandbox's own data store calls may be for them.
    if (options.subject) await this.serve(endpoint.sandboxId, routeKey, options.subject);
    return endpoint;
  }

  /** why: remembers the subjects already recorded for a sandbox, so a busy scope is not written to on every call. */
  private readonly served = new Map<string, Set<string>>();

  private async serve(sandboxId: string, routeKey: string, subject: string): Promise<void> {
    let known = this.served.get(sandboxId);
    if (known?.has(subject)) return;
    const added = await this.store().allowSubject(sandboxId, subject, MAX_SUBJECTS);
    if (!added) {
      throw new OrchestratorError(
        'bad_request',
        `the sandbox for ${routeKey} already serves ${MAX_SUBJECTS} people, and cannot serve another`
      );
    }
    if (!known) {
      known = new Set();
      this.served.set(sandboxId, known);
      // why: bounded. The oldest sandbox's memory goes first, and is read again if needed.
      if (this.served.size > 5_000) {
        const oldest = this.served.keys().next().value;
        if (oldest !== undefined) this.served.delete(oldest);
      }
    }
    known.add(subject);
  }

  /**
   * security: a sandbox may make data store calls only for the subjects
   * it has been asked to serve. A person's own sandbox serves that person,
   * and a code space's serves the space's checkout, from the start.
   */
  static servedBy(row: SandboxRecord): string[] {
    const own = row.kind === 'user' || row.routeKey.startsWith('code-space:') ? [row.routeKey] : [];
    return [...new Set([...own, ...row.subjects])];
  }

  private async ensureOnce(routeKey: string, verify: boolean): Promise<SandboxEndpoint> {
    const store = this.store();
    const deadline = this.now() + this.readyTimeoutMs;
    let mustVerify = verify;
    for (;;) {
      const row = await store.live(routeKey);
      if (!row) {
        const claimed = await store.claim({
          id: this.newId(),
          routeKey,
          kind: sandboxKindOf(routeKey),
          provider: this.provider.name,
          build: this.build,
          at: this.at(),
        });
        // invariant: null means another call claimed it first; read theirs.
        if (claimed) return this.provision(claimed);
        continue;
      }
      if (row.state === 'running') {
        const stale = this.now() - row.verifiedAt.getTime() > this.verifyAfterMs;
        if (mustVerify || stale || !row.address) {
          const settled = await this.verifyRunning(row);
          if (!settled) {
            // why: the row has moved (suspended, deleted), so look again, without asking twice.
            mustVerify = false;
            if (this.now() > deadline) throw this.notReady(row);
            continue;
          }
          await store.touch(row.id, this.at());
          return this.endpointOf(row, settled);
        }
        await store.touch(row.id, this.at());
        return this.endpointOf(row, row.address);
      }
      if (row.state === 'suspended') {
        const mine = await store.transition({
          id: row.id,
          from: ['suspended'],
          to: 'resuming',
          at: this.at(),
        });
        if (mine) return this.resume(row);
        continue;
      }
      // why: someone is making, resuming, suspending or removing it. An
      // abandoned transition is the sweep's to put right; here it is
      // put right at once rather than waited out.
      if (this.now() - row.stateChangedAt.getTime() > this.staleTransitionMs) {
        await this.recover(row);
        continue;
      }
      if (this.now() > deadline) throw this.notReady(row);
      await this.sleep(POLL_MS);
    }
  }

  private notReady(row: SandboxRecord): OrchestratorError {
    return new OrchestratorError(
      'starting',
      `the sandbox is still ${row.state} and has not answered yet; try again shortly`
    );
  }

  /**
   * invariant: null means the row was moved to what the provider says
   * instead (suspended by the platform, gone) or is between states.
   */
  private async verifyRunning(row: SandboxRecord): Promise<string | null> {
    const store = this.store();
    let seen: ProviderSandbox | null;
    try {
      seen = row.providerId ? await this.provider.inspect(row.providerId) : null;
    } catch (error) {
      throw new OrchestratorError('provider', messageOf(error));
    }
    if (!seen || seen.state === 'failed') {
      if (seen && row.providerId)
        await this.provider.destroy(row.providerId).catch(() => undefined);
      await store.transition({
        id: row.id,
        from: ['running'],
        to: 'deleted',
        at: this.at(),
        address: null,
        error: seen ? 'the provider says it will not run again' : 'the provider no longer has it',
      });
      this.logger.warn(
        'sandbox for {scope} is gone at the provider; a new one is made on this call, and what the old one held is not carried over',
        this.attrs(row)
      );
      return null;
    }
    if (seen.state === 'suspended') {
      // why: the platform's own idle rule got there first.
      await store.transition({
        id: row.id,
        from: ['running'],
        to: 'suspended',
        at: this.at(),
        address: null,
      });
      return null;
    }
    if (seen.state !== 'running' || !seen.address) {
      await this.sleep(POLL_MS);
      return null;
    }
    if (seen.address !== row.address) {
      // vendor: a restarted container may come back at another address.
      await store.transition({
        id: row.id,
        from: ['running'],
        to: 'running',
        at: this.at(),
        address: seen.address,
      });
    } else {
      await store.verified(row.id, this.at());
    }
    return seen.address;
  }

  private async waitReady(providerId: string): Promise<string> {
    const deadline = this.now() + this.readyTimeoutMs;
    for (;;) {
      const seen = await this.provider.inspect(providerId);
      if (!seen) throw new OrchestratorError('provider', 'the provider lost the sandbox');
      if (seen.state === 'failed') {
        throw new OrchestratorError('provider', 'the sandbox failed to start');
      }
      if (seen.state === 'suspended') {
        throw new OrchestratorError('provider', 'the sandbox stopped before it answered');
      }
      if (seen.state === 'running' && seen.address) {
        const health = await this.probe(seen.address, await this.providerHeaders());
        if (health !== null) {
          this.lastHealth = health;
          return seen.address;
        }
      }
      if (this.now() > deadline) {
        throw new OrchestratorError(
          'starting',
          'the sandbox did not answer in time; try again shortly'
        );
      }
      await this.sleep(POLL_MS);
    }
  }

  private async provision(row: SandboxRecord): Promise<SandboxEndpoint> {
    const store = this.store();
    let providerId: string | null = null;
    try {
      ({ providerId } = await this.provider.create(this.specOf(row)));
      // why: recorded before it answers, so an orchestrator that dies here leaves a row that names the machine.
      await store.transition({
        id: row.id,
        from: ['provisioning'],
        to: 'provisioning',
        at: this.at(),
        providerId,
      });
      const address = await this.waitReady(providerId);
      // invariant: what the scope's last sandbox held is brought back before anyone is served.
      await this.restore(row, address);
      const mine = await store.transition({
        id: row.id,
        from: ['provisioning'],
        to: 'running',
        at: this.at(),
        address,
      });
      if (!mine) throw new OrchestratorError('provider', 'the sandbox was removed while starting');
      this.logger.info('sandbox for {scope} is up on {provider}', this.attrs(row));
      return this.endpointOf(row, address);
    } catch (error) {
      if (providerId) await this.provider.destroy(providerId).catch(() => undefined);
      await store.transition({
        id: row.id,
        from: ['provisioning'],
        to: 'deleted',
        at: this.at(),
        address: null,
        error: messageOf(error),
      });
      this.logger.error(
        'sandbox for {scope} could not be made on {provider}: {error}; the call it was for was not served',
        { ...this.attrs(row), error: messageOf(error) }
      );
      throw error instanceof OrchestratorError
        ? error
        : new OrchestratorError('provider', messageOf(error));
    }
  }

  private async resume(row: SandboxRecord): Promise<SandboxEndpoint> {
    const store = this.store();
    const providerId = row.providerId;
    try {
      if (!providerId) throw new OrchestratorError('provider', 'the sandbox has no machine');
      await this.provider.resume(providerId);
      const address = await this.waitReady(providerId);
      const mine = await store.transition({
        id: row.id,
        from: ['resuming'],
        to: 'running',
        at: this.at(),
        address,
      });
      if (!mine) throw new OrchestratorError('provider', 'the sandbox was removed while resuming');
      await store.touch(row.id, this.at());
      this.logger.info('sandbox for {scope} resumed', this.attrs(row));
      return this.endpointOf(row, address);
    } catch (error) {
      // why: gone at the provider, the next call makes a new one. Otherwise
      // it is still suspended there, and the next call tries again.
      const seen = providerId
        ? await this.provider.inspect(providerId).catch(() => undefined)
        : null;
      const gone = seen === null || seen?.state === 'failed';
      if (gone && providerId) await this.provider.destroy(providerId).catch(() => undefined);
      await store.transition({
        id: row.id,
        from: ['resuming'],
        to: gone ? 'deleted' : 'suspended',
        at: this.at(),
        address: null,
        error: messageOf(error),
      });
      this.logger.error(
        'sandbox for {scope} could not be resumed: {error}; the call it was for was not served',
        { ...this.attrs(row), error: messageOf(error) }
      );
      throw error instanceof OrchestratorError
        ? error
        : new OrchestratorError('provider', messageOf(error));
    }
  }

  /**
   * invariant: an abandoned transition is put right from what the
   * provider says. A sandbox that was being suspended or resumed is
   * whatever it now is; one that was being made or removed is removed.
   */
  private async recover(row: SandboxRecord): Promise<void> {
    const store = this.store();
    const from: SandboxState[] = [row.state];
    const providerId = row.providerId ?? (await this.findMachine(row.id));
    if (row.state === 'suspending' || row.state === 'resuming' || row.state === 'archiving') {
      const seen = providerId ? await this.provider.inspect(providerId) : null;
      if (seen?.state === 'running' && seen.address) {
        await store.transition({
          id: row.id,
          from,
          to: 'running',
          at: this.at(),
          address: seen.address,
        });
        return;
      }
      if (seen && seen.state !== 'failed') {
        // why: suspended, or still on its way there. A call that wants it resumes it.
        await store.transition({ id: row.id, from, to: 'suspended', at: this.at(), address: null });
        return;
      }
    }
    if (providerId) await this.provider.destroy(providerId);
    await store.transition({
      id: row.id,
      from,
      to: 'deleted',
      at: this.at(),
      address: null,
      ...(row.state === 'deleting' ? {} : { error: `abandoned while ${row.state}` }),
    });
  }

  /** why: for a row that never recorded its machine, which is found by the id it is labelled with. */
  private async findMachine(sandboxId: string): Promise<string | null> {
    const machines = await this.provider.list();
    return machines.find((machine) => machine.sandboxId === sandboxId)?.providerId ?? null;
  }

  /**
   * invariant: null where the provider has no such door (the worker's own
   * preview proxy is used instead).
   */
  async expose(routeKey: string, port: number, emails: string[]): Promise<{ url: string } | null> {
    if (!this.provider.exposePort) return null;
    if (!Number.isInteger(port) || port < 1024 || port > 65_535 || port === SANDBOX_WORKER_PORT) {
      throw new OrchestratorError('bad_request', 'not a port a preview can be served on');
    }
    // security: an empty list would mean everyone in the directory.
    if (emails.length === 0 || emails.some((email) => !/^[^\s@]+@[^\s@]+$/.test(email))) {
      throw new OrchestratorError('bad_request', 'name the people the port is opened to');
    }
    await this.ensure(routeKey);
    const row = await this.store().live(routeKey);
    if (!row?.providerId) throw new OrchestratorError('starting', 'the sandbox is not up yet');
    try {
      return await this.provider.exposePort(row.providerId, port, { emails });
    } catch (error) {
      throw new OrchestratorError('provider', messageOf(error));
    }
  }

  /** invariant: false where there was nothing to close. */
  async unexpose(routeKey: string, port: number): Promise<boolean> {
    const row = await this.store().live(routeKey);
    if (!this.provider.unexposePort || !row?.providerId) return false;
    try {
      await this.provider.unexposePort(row.providerId, port);
    } catch (error) {
      throw new OrchestratorError('provider', messageOf(error));
    }
    return true;
  }

  /** invariant: removes it whatever it is doing; false when the scope has none. */
  async remove(routeKey: string, reason: string | null = null): Promise<boolean> {
    const row = await this.store().live(routeKey);
    const removed = row ? await this.destroy(row, [row.state], reason) : false;
    // invariant: removed on request means its work too. Nothing is left to bring back.
    const archive = this.archives ? await this.archives.store().remove(routeKey) : null;
    if (archive && this.archives) await this.archives.blobs.delete(archive.blobKey);
    return removed || archive !== null;
  }

  /**
   * why: a transfer can outlast the time after which a transition is
   * taken for abandoned, and another orchestrator must not step in half
   * way. So while `work` runs, the row keeps saying it is still in `state`.
   */
  private async keepingAlive<T>(
    row: SandboxRecord,
    state: SandboxState,
    work: () => Promise<T>
  ): Promise<T> {
    const timer = setInterval(() => {
      void this.store()
        .transition({ id: row.id, from: [state], to: state, at: this.at() })
        .catch(() => undefined);
    }, KEEP_ALIVE_MS);
    timer.unref?.();
    try {
      return await work();
    } finally {
      clearInterval(timer);
    }
  }

  /** invariant: throws when the archive cannot be unpacked. */
  private async restore(row: SandboxRecord, address: string): Promise<void> {
    const archives = this.archives;
    if (!archives) return;
    const archive = await archives.store().get(row.routeKey);
    if (!archive) return;
    const body = await archives.blobs.get(archive.blobKey);
    if (!body) {
      // why: the record outlived its object (the store's own retention, an
      // operator). Nothing can be brought back; the scope starts empty.
      await archives.store().remove(row.routeKey);
      this.logger.warn(
        'the archive of the sandbox for {scope} is no longer in the blob store; the new sandbox starts empty',
        this.attrs(row)
      );
      return;
    }
    await this.keepingAlive(row, 'provisioning', async () =>
      this.transfer.upload(await this.endpointOf(row, address), body)
    );
    this.logger.info(
      'sandbox for {scope} was restored from its archive ({sizeBytes} bytes, taken {archivedAt})',
      {
        ...this.attrs(row),
        sizeBytes: archive.sizeBytes,
        archivedAt: archive.createdAt.toISOString(),
      }
    );
  }

  /**
   * invariant: where archives are kept, the machine is only removed once
   * the archive is written and recorded. If anything fails before that the
   * sandbox is put back, suspended, to be tried again later.
   */
  private async evict(row: SandboxRecord): Promise<'evicted' | 'archived' | 'skipped'> {
    const archives = this.archives;
    if (!archives) {
      return (await this.destroy(row, ['running', 'suspended'], null)) ? 'evicted' : 'skipped';
    }
    const store = this.store();
    const mine = await store.transition({
      id: row.id,
      from: ['running', 'suspended'],
      to: 'archiving',
      at: this.at(),
    });
    if (!mine) return 'skipped';
    const providerId = row.providerId;
    try {
      const seen = providerId ? await this.provider.inspect(providerId) : null;
      if (!providerId || !seen || seen.state === 'failed') {
        // why: nothing left to archive. The machine went by itself.
        if (providerId && seen) await this.provider.destroy(providerId);
        await store.transition({
          id: row.id,
          from: ['archiving'],
          to: 'deleted',
          at: this.at(),
          address: null,
          error: 'the provider no longer had it when it came to be archived',
        });
        return 'evicted';
      }
      // invariant: only a running sandbox can hand over what it holds.
      if (seen.state !== 'running') await this.provider.resume(providerId);
      const address = await this.waitReady(providerId);
      const blobKey = archiveBlobKey(row.routeKey, row.id);
      const { sizeBytes } = await this.keepingAlive(row, 'archiving', async () =>
        archives.blobs.put(
          blobKey,
          await this.transfer.download(await this.endpointOf(row, address))
        )
      );
      const previous = await archives.store().put({
        routeKey: row.routeKey,
        sandboxId: row.id,
        blobKey,
        sizeBytes,
        createdAt: this.at(),
      });
      if (previous && previous.blobKey !== blobKey) {
        await archives.blobs.delete(previous.blobKey).catch(() => undefined);
      }
      this.logger.info('sandbox for {scope} was archived ({sizeBytes} bytes) before eviction', {
        ...this.attrs(row),
        sizeBytes,
      });
    } catch (error) {
      // why: back as it was, suspended; the sweep comes back to it later.
      if (providerId) await this.provider.suspend(providerId).catch(() => undefined);
      await store.transition({
        id: row.id,
        from: ['archiving'],
        to: 'suspended',
        at: this.at(),
        address: null,
        error: `could not be archived: ${messageOf(error)}`,
      });
      throw error;
    }
    // invariant: archived and recorded, so now the machine may go. If
    // another orchestrator took the row for abandoned meanwhile, it stays.
    const going = await store.transition({
      id: row.id,
      from: ['archiving'],
      to: 'deleting',
      at: this.at(),
    });
    if (!going) return 'skipped';
    await this.provider.destroy(providerId);
    await store.transition({
      id: row.id,
      from: ['deleting'],
      to: 'deleted',
      at: this.at(),
      address: null,
    });
    return 'archived';
  }

  private async destroy(
    row: SandboxRecord,
    from: SandboxState[],
    reason: string | null
  ): Promise<boolean> {
    const store = this.store();
    const mine = await store.transition({ id: row.id, from, to: 'deleting', at: this.at() });
    if (!mine) return false;
    const providerId = row.providerId ?? (await this.findMachine(row.id));
    // invariant: a failure here leaves the row `deleting`; the sweep finishes it.
    if (providerId) await this.provider.destroy(providerId);
    await store.transition({
      id: row.id,
      from: ['deleting'],
      to: 'deleted',
      at: this.at(),
      address: null,
      error: reason,
    });
    return true;
  }

  /**
   * invariant: safe to run from several orchestrators at once, and to run
   * again after any failure.
   */
  async sweep(): Promise<SweepReport> {
    const store = this.store();
    const report: SweepReport = {
      suspended: 0,
      removed: 0,
      outdated: 0,
      archived: 0,
      archivesExpired: 0,
      recovered: 0,
      orphans: 0,
      purged: 0,
      failures: 0,
    };
    const now = this.now();
    const guard = async (row: SandboxRecord, what: string, work: () => Promise<void>) => {
      try {
        await work();
      } catch (error) {
        report.failures += 1;
        this.logger.warn(
          'sandbox for {scope} could not be {what}: {error}; it is tried again on the next sweep',
          {
            ...this.attrs(row),
            what,
            error: messageOf(error),
          }
        );
      }
    };

    const abandoned = await store.list({
      states: TRANSITIONAL,
      stateChangedBefore: new Date(now - this.staleTransitionMs),
      limit: this.sweepBatch,
    });
    for (const row of abandoned) {
      await guard(row, 'recovered', async () => {
        await this.recover(row);
        report.recovered += 1;
      });
    }

    // why: one whose eviction failed is left a while before it is tried
    // again; its state last changed when it failed.
    const expired = await store.list({
      states: ['running', 'suspended'],
      lastActiveBefore: new Date(now - this.idleDeleteMs),
      stateChangedBefore: new Date(now - this.evictRetryMs),
      limit: this.sweepBatch,
    });
    for (const row of expired) {
      await guard(row, 'evicted', async () => {
        const outcome = await this.evict(row);
        if (outcome === 'skipped') return;
        report.removed += 1;
        if (outcome === 'archived') report.archived += 1;
        this.logger.info('sandbox for {scope} was evicted after being idle since {idleSince}', {
          ...this.attrs(row),
          idleSince: row.lastActiveAt.toISOString(),
        });
      });
    }

    const idleCut = new Date(now - this.idleSuspendMs);

    // why: a sandbox keeps the image and the environment it was made with
    // through every suspend and resume, so evicting one another release
    // made is the only way it takes up an upgrade's. Only where archives
    // are kept, since without them an eviction would cost the scope its
    // work on every upgrade, and only once it has gone as long without a
    // call as would have had it suspended, so nothing in flight is cut off.
    if (this.build && this.archives) {
      const outdated = await store.list({
        states: ['running', 'suspended'],
        buildOtherThan: this.build,
        lastActiveBefore: idleCut,
        stateChangedBefore: new Date(now - this.evictRetryMs),
        limit: this.sweepBatch,
      });
      for (const row of outdated) {
        await guard(row, 'evicted', async () => {
          // why: a call may have landed since the list. It keeps running.
          const fresh = await store.get(row.id);
          if (!fresh || fresh.lastActiveAt.getTime() >= idleCut.getTime()) return;
          const outcome = await this.evict(row);
          if (outcome === 'skipped') return;
          report.removed += 1;
          report.outdated += 1;
          if (outcome === 'archived') report.archived += 1;
          this.logger.info(
            'sandbox for {scope} was made by another release ({madeBy}) than this one ({build}); it was archived and removed, and the next call for {scope} makes one from this release',
            { ...this.attrs(row), madeBy: row.build ?? 'not recorded', build: this.build }
          );
        });
      }
    }

    const idle = await store.list({
      states: ['running'],
      lastActiveBefore: idleCut,
      limit: this.sweepBatch,
    });
    for (const row of idle) {
      await guard(row, 'suspended', async () => {
        if (await this.suspendIdle(row, idleCut)) report.suspended += 1;
      });
    }

    try {
      const graceCut = now - this.staleTransitionMs;
      for (const machine of await this.provider.list()) {
        if (!machine.sandboxId) continue;
        // why: just made, its row may not have its name yet.
        if (machine.createdAt && machine.createdAt.getTime() > graceCut) continue;
        const row = await store.get(machine.sandboxId);
        if (row && row.state !== 'deleted') continue;
        await this.provider.destroy(machine.providerId);
        report.orphans += 1;
        this.logger.warn('a sandbox machine with no record ({machine}) was removed', {
          component: COMPONENT,
          machine: machine.providerId,
          sandbox: machine.sandboxId,
          provider: this.provider.name,
        });
      }
    } catch (error) {
      report.failures += 1;
      this.logger.warn(
        'the provider could not be asked for its sandboxes: {error}; machines with no record are left until the next sweep',
        { component: COMPONENT, provider: this.provider.name, error: messageOf(error) }
      );
    }

    if (this.archives) {
      const archives = this.archives;
      try {
        const retentionMs = await this.archiveRetentionMs();
        const stale =
          retentionMs === null
            ? []
            : await archives.store().listOlderThan(new Date(now - retentionMs), this.sweepBatch);
        for (const archive of stale) {
          await archives.store().remove(archive.routeKey);
          await archives.blobs.delete(archive.blobKey);
          report.archivesExpired += 1;
        }
      } catch (error) {
        report.failures += 1;
        this.logger.warn(
          'expired sandbox archives could not be dropped: {error}; they are tried again on the next sweep',
          { component: COMPONENT, error: messageOf(error) }
        );
      }
    }

    report.purged = await store.purgeDeleted(new Date(now - this.keepDeletedMs));
    return report;
  }

  private async suspendIdle(row: SandboxRecord, idleCut: Date): Promise<boolean> {
    const store = this.store();
    const mine = await store.transition({
      id: row.id,
      from: ['running'],
      to: 'suspending',
      at: this.at(),
    });
    if (!mine) return false;
    // why: a call may have landed between the list and the claim. It keeps running.
    const fresh = await store.get(row.id);
    if (!row.providerId || !fresh || fresh.lastActiveAt.getTime() >= idleCut.getTime()) {
      await store.transition({ id: row.id, from: ['suspending'], to: 'running', at: this.at() });
      return false;
    }
    try {
      await this.provider.suspend(row.providerId);
    } catch (error) {
      await store.transition({ id: row.id, from: ['suspending'], to: 'running', at: this.at() });
      throw error;
    }
    await store.transition({
      id: row.id,
      from: ['suspending'],
      to: 'suspended',
      at: this.at(),
      address: null,
    });
    this.logger.info('sandbox for {scope} was suspended after being idle', this.attrs(row));
    return true;
  }
}
