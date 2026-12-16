/**
 * invariant: secrets are write-only. A stored one shows as stored, a blank
 * field keeps it, and a save clears what was typed.
 *
 * why: what makes a setup valid is not decided here. The server checks it
 * (@renkei/sandbox-client orchestrator-config.ts) and its sentence is shown
 * as it came.
 */

import type { SandboxesView } from '@/lib/sandboxes-admin';

export interface EnvRow {
  name: string;
  /** invariant: what was typed this visit; blank keeps a stored value. */
  value: string;
}

export interface SandboxesDraft {
  enabled: boolean;
  provider: 'azure' | 'docker';
  /** invariant: where a sandbox reaches the orchestrator. */
  callbackUrl: string;
  idleSuspendMinutes: string;
  idleEvictHours: string;
  azure: {
    subscriptionId: string;
    resourceGroup: string;
    sandboxGroup: string;
    region: string;
    endpoint: string;
    /**
     * invariant: blank means the orchestrator has the image for its build
     * made from `imageRepository`.
     */
    diskImage: string;
    imageRepository: string;
    cpu: string;
    memory: string;
    disk: string;
    suspendMode: 'Memory' | 'Disk';
    vnetConnection: string;
    portAuth: 'entra' | 'anonymous';
    /** invariant: one identity per line. */
    entraAllowed: string;
    /** invariant: one range per line. */
    allowedCidrs: string;
    tenantId: string;
    clientId: string;
  };
  /** invariant: typed this visit; blank keeps the stored one. */
  azureClientSecret: string;
  docker: {
    image: string;
    host: string;
    /** invariant: comma-separated. */
    networks: string;
    publishHost: string;
    suspend: 'stop' | 'pause';
    nestedEngine: boolean;
    memoryMb: string;
    cpus: string;
  };
  env: EnvRow[];
}

export type CheckJob = NonNullable<SandboxesView['check']>;

export interface SandboxesState {
  /** invariant: the setup as last read or saved; null when it could not be read. */
  view: SandboxesView | null;
  draft: SandboxesDraft;
  /** invariant: the test running, or the last one; null when there has been none. */
  check: CheckJob | null;
  busy: 'save' | 'test' | 'cancel' | 'image' | null;
  notice: string | null;
  error: string | null;
}

export type SandboxesAction =
  | { type: 'set'; patch: Partial<Omit<SandboxesDraft, 'azure' | 'docker' | 'env'>> }
  | { type: 'setAzure'; patch: Partial<SandboxesDraft['azure']> }
  | { type: 'setDocker'; patch: Partial<SandboxesDraft['docker']> }
  | { type: 'envAdded' }
  | { type: 'envNamed'; index: number; name: string }
  | { type: 'envValued'; index: number; value: string }
  | { type: 'envRemoved'; index: number }
  | { type: 'sent'; what: 'save' | 'test' | 'cancel' | 'image' }
  | { type: 'saved'; view: SandboxesView }
  | { type: 'imagePrepared'; view: SandboxesView }
  /** invariant: a test was started (or the running one answered), or cancelling it was asked. */
  | { type: 'checkStarted'; job: CheckJob }
  | { type: 'checkRead'; job: CheckJob | null }
  | { type: 'failed'; message: string };

/**
 * why: no database URL, because a sandbox has no database access (its worker
 * asks the orchestrator).
 */
export const SUGGESTED_ENV = [
  'DELEGATE_WORKER_URL',
  'DELEGATE_WORKER_API_KEY',
  'SANDBOX_ENV_SECRETS_KEY',
  'LOG_ENCRYPTION_KEY',
];

export function draftOf(view: SandboxesView | null): SandboxesDraft {
  const settings = view?.settings;
  const azure = settings?.azure;
  const docker = settings?.docker;
  return {
    enabled: view?.configured ? view.enabled : true,
    provider: settings?.provider ?? 'azure',
    callbackUrl: settings?.callbackUrl ?? '',
    idleSuspendMinutes: String(settings?.idleSuspendMinutes ?? 15),
    idleEvictHours: String(settings?.idleEvictHours ?? 24),
    azure: {
      subscriptionId: azure?.subscriptionId ?? '',
      resourceGroup: azure?.resourceGroup ?? '',
      sandboxGroup: azure?.sandboxGroup ?? '',
      region: azure?.region ?? '',
      endpoint: azure?.endpoint ?? '',
      diskImage: azure?.diskImage ?? '',
      imageRepository: azure?.imageRepository ?? '',
      cpu: azure?.cpu ?? '2000m',
      memory: azure?.memory ?? '4096Mi',
      disk: azure?.disk ?? '40Gi',
      suspendMode: azure?.suspendMode ?? 'Memory',
      vnetConnection: azure?.vnetConnection ?? '',
      portAuth: azure?.portAuth ?? 'entra',
      entraAllowed: (azure?.entraAllowed ?? []).join('\n'),
      allowedCidrs: (azure?.allowedCidrs ?? []).join('\n'),
      tenantId: azure?.tenantId ?? '',
      clientId: azure?.clientId ?? '',
    },
    azureClientSecret: '',
    docker: {
      image: docker?.image ?? 'renkei-sandbox:latest',
      host: docker?.host ?? '',
      networks: (docker?.networks ?? ['renkei-sandbox']).join(', '),
      publishHost: docker?.publishHost ?? '',
      suspend: docker?.suspend ?? 'stop',
      nestedEngine: docker?.nestedEngine ?? false,
      memoryMb: String(docker?.memoryMb ?? 4096),
      cpus: String(docker?.cpus ?? 0),
    },
    env: (view?.configured ? (settings?.envNames ?? []) : SUGGESTED_ENV).map((name) => ({
      name,
      value: '',
    })),
  };
}

export function init(view: SandboxesView | null): SandboxesState {
  return {
    view,
    draft: draftOf(view),
    check: view?.check ?? null,
    busy: null,
    notice: null,
    error: null,
  };
}

function answerOf(job: CheckJob): { notice: string | null; error: string | null } {
  if (job.state === 'running') return { notice: null, error: null };
  const detail =
    job.detail ?? (job.state === 'passed' ? 'The test passed.' : 'The test did not pass.');
  return job.state === 'passed' ? { notice: detail, error: null } : { notice: null, error: detail };
}

export function reducer(state: SandboxesState, action: SandboxesAction): SandboxesState {
  const edited = (draft: SandboxesDraft): SandboxesState => ({
    ...state,
    draft,
    notice: null,
    error: null,
  });
  switch (action.type) {
    case 'set':
      return edited({ ...state.draft, ...action.patch });
    case 'setAzure':
      return edited({ ...state.draft, azure: { ...state.draft.azure, ...action.patch } });
    case 'setDocker':
      return edited({ ...state.draft, docker: { ...state.draft.docker, ...action.patch } });
    case 'envAdded':
      return edited({ ...state.draft, env: [...state.draft.env, { name: '', value: '' }] });
    case 'envNamed':
      return edited({
        ...state.draft,
        env: state.draft.env.map((row, index) =>
          // invariant: a variable's name is capitals, digits and underscores,
          // and is typed as such.
          index === action.index
            ? { ...row, name: action.name.toUpperCase().replace(/[^A-Z0-9_]/g, '_') }
            : row
        ),
      });
    case 'envValued':
      return edited({
        ...state.draft,
        env: state.draft.env.map((row, index) =>
          index === action.index ? { ...row, value: action.value } : row
        ),
      });
    case 'envRemoved':
      return edited({
        ...state.draft,
        env: state.draft.env.filter((_row, index) => index !== action.index),
      });
    case 'sent':
      return { ...state, busy: action.what, notice: null, error: null };
    case 'saved':
      // invariant: the server's answer is the setup now; what was typed as a
      // secret is gone from the page.
      return {
        view: action.view,
        draft: draftOf(action.view),
        check: state.check,
        busy: null,
        notice: 'Saved.',
        error: null,
      };
    case 'imagePrepared':
      // invariant: only what the orchestrator says changes; what is being
      // typed stays.
      return {
        ...state,
        view: action.view,
        busy: null,
        notice: null,
        error: null,
      };
    case 'checkStarted':
      return { ...state, busy: null, check: action.job, ...answerOf(action.job) };
    case 'checkRead': {
      const was = state.check;
      const job = action.job;
      if (!job) return state;
      // invariant: the answer is shown once, when the test this page watched
      // ends.
      const ended = job.state !== 'running' && (was?.state === 'running' || was?.id !== job.id);
      return { ...state, check: job, ...(ended ? answerOf(job) : {}) };
    }
    case 'failed':
      return { ...state, busy: null, notice: null, error: action.message };
  }
}

/** invariant: Save and Test are one at a time. */
export function canSubmit(state: SandboxesState): boolean {
  return state.busy === null;
}

export function saveLabel(state: SandboxesState): string {
  return state.busy === 'save' ? 'Saving…' : 'Save';
}

export function testRunning(state: SandboxesState): boolean {
  return state.check?.state === 'running';
}

export function canTest(state: SandboxesState): boolean {
  return state.busy === null && !testRunning(state);
}

export function testLabel(state: SandboxesState): string {
  if (state.busy === 'test') return 'Starting the test…';
  return testRunning(state) ? 'Testing…' : 'Test connection';
}

export function canCancelTest(state: SandboxesState): boolean {
  return state.busy === null && testRunning(state);
}

export function cancelTestLabel(state: SandboxesState): string {
  return state.busy === 'cancel' ? 'Cancelling…' : 'Cancel test';
}

export function testSteps(state: SandboxesState): string[] {
  return state.check?.steps.map((step) => step.text) ?? [];
}

export function runningTestId(state: SandboxesState): string | null {
  return testRunning(state) ? (state.check?.id ?? null) : null;
}

export function leavesImageToOrchestrator(state: SandboxesState): boolean {
  return state.draft.provider === 'azure' && state.draft.azure.diskImage.trim() === '';
}

/**
 * why: null while the image is prepared, or when it failed, because the
 * orchestrator's own line says so then.
 */
export function imageLine(state: SandboxesState): string | null {
  const image = state.view?.orchestrator.image;
  if (!image || image.state !== 'ready') return null;
  return `Sandboxes boot from the disk image built for build ${image.build}${
    image.diskImageId ? ` (${image.diskImageId})` : ''
  }, from ${image.base}.`;
}

export function canPrepareImage(state: SandboxesState): boolean {
  return state.busy === null && state.view?.orchestrator.image?.state === 'failed';
}

export function prepareImageLabel(state: SandboxesState): string {
  return state.busy === 'image' ? 'Asking…' : 'Prepare the disk image again';
}

export function usesServicePrincipal(state: SandboxesState): boolean {
  return Boolean(state.draft.azure.tenantId.trim() || state.draft.azure.clientId.trim());
}

export function asksEntraAllowed(state: SandboxesState): boolean {
  return state.draft.azure.portAuth === 'entra';
}

export function envIsStored(state: SandboxesState, name: string): boolean {
  return Boolean(name) && (state.view?.envStored ?? []).includes(name);
}

export function envPlaceholder(state: SandboxesState, name: string): string {
  return envIsStored(state, name) ? '•••••••• (stored; leave blank to keep)' : 'value';
}

export function clientSecretPlaceholder(state: SandboxesState): string {
  return state.view?.hasAzureClientSecret
    ? '•••••••• (stored; leave blank to keep)'
    : 'client secret';
}

function lines(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** invariant: the whole setup is sent, secrets only where one was typed. */
export function requestBody(state: SandboxesState): Record<string, unknown> {
  const { draft } = state;
  const named = draft.env.filter((row) => row.name.trim());
  const envValues: Record<string, string> = {};
  for (const row of named) {
    if (row.value !== '') envValues[row.name.trim()] = row.value;
  }
  return {
    enabled: draft.enabled,
    provider: draft.provider,
    callbackUrl: draft.callbackUrl.trim(),
    idleSuspendMinutes: draft.idleSuspendMinutes.trim(),
    idleEvictHours: draft.idleEvictHours.trim(),
    azure: {
      ...draft.azure,
      entraAllowed: lines(draft.azure.entraAllowed),
      allowedCidrs: lines(draft.azure.allowedCidrs),
    },
    docker: {
      ...draft.docker,
      networks: lines(draft.docker.networks),
      memoryMb: draft.docker.memoryMb.trim(),
      cpus: draft.docker.cpus.trim(),
    },
    envNames: named.map((row) => row.name.trim()),
    envValues,
    azureClientSecret: draft.azureClientSecret || null,
  };
}

export type SetupBadge = 'Not configured' | 'Enabled' | 'Disabled';

export function badge(state: SandboxesState): SetupBadge {
  if (!state.view?.configured) return 'Not configured';
  return state.view.enabled ? 'Enabled' : 'Disabled';
}

export function orchestratorLine(state: SandboxesState): {
  tone: 'ok' | 'warn' | 'off';
  text: string;
} {
  const orchestrator = state.view?.orchestrator;
  if (!orchestrator || !orchestrator.wired) {
    return {
      tone: 'off',
      text: 'This deployment runs no sandbox orchestrator, so nothing here is in use: sandboxes are served by the shared sandbox worker. Set SANDBOX_ORCHESTRATOR_URL on the app to use one.',
    };
  }
  if (!orchestrator.reachable) {
    return { tone: 'warn', text: 'The sandbox orchestrator is not answering.' };
  }
  const image = orchestrator.image;
  if (
    orchestrator.problem &&
    image?.state === 'ready' &&
    /is being prepared/.test(orchestrator.problem)
  ) {
    // why: the image finished a moment before the orchestrator took it up,
    // which is not a problem to show.
    return {
      tone: 'ok',
      text: `The disk image for build ${image.build} is ready; the orchestrator is making sandboxes from it.`,
    };
  }
  if (orchestrator.problem) {
    return { tone: 'warn', text: `No sandbox can be made: ${orchestrator.problem}.` };
  }
  return {
    tone: 'ok',
    text: `The orchestrator is making sandboxes on ${orchestrator.provider === 'azure' ? 'Azure' : orchestrator.provider === 'docker' ? 'Docker' : (orchestrator.provider ?? 'its provider')}. A saved change takes effect within a quarter of a minute.`,
  };
}
