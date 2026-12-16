/**
 * security: the ONLY way any other process touches scratch-space bytes. This
 * process holds no scratch disk of its own; the worker (apps/worker-sandbox)
 * resolves every operation against the CALLER's own (tenantId, subject) scope,
 * which is why every function here carries the caller's `subject`.
 *
 * why: shared between apps/web (the interactive sandbox_* tools) and apps/worker
 * (the document-ocr-pipeline batch handler staging OCR results), which both
 * reach the same isolated worker over the same authenticated HTTP seam.
 *
 * invariant: SANDBOX_WORKER_URL and SANDBOX_WORKER_API_KEY are absent or set
 * together. A missing pair means every operation answers 'unconfigured': the
 * sandbox is down, never open. A feature (browser, charts, workspaces, services,
 * scripts) is served only where the organization's own settings turn it on AND
 * the worker reports it can do it; `sandboxFeatures` is that check.
 *
 * why: errors keep the worker's tag and message so each surface phrases its own
 * refusals. `clientFailure` gives callers one shared status and string mapping
 * so a person and a model hear the same answer.
 */

import { getOrgSettings } from '@renkei/settings';
import { isRecord } from '@renkei/guards';
import {
  forgetSandboxEndpoint,
  sandboxConfig,
  sandboxAuthHeaders,
  sandboxEndpointFor,
  sandboxEndpoints,
  sandboxRouteKey,
  type SandboxEndpoint,
} from './routing';

export {
  SANDBOX_INSTANCE_LIVE_MS,
  resetSandboxRoutingForTests,
  sandboxConfig,
  sandboxEndpointFor,
  cancelSandboxCheck,
  notStartedCheck,
  sandboxCheckStatus,
  startSandboxCheck,
  type SandboxCheckJob,
  exposeSandboxPort,
  sandboxOrchestratorConfig,
  sandboxOrchestratorStatus,
  prepareSandboxImage,
  type SandboxImageStatus,
  sandboxRouteKey,
  unexposeSandboxPort,
  type SandboxEndpoint,
  type SandboxOrchestratorStatus,
} from './routing';

export {
  AZURE_CLIENT_SECRET_KEY,
  DEFAULT_ORCHESTRATOR_SETTINGS,
  DEFAULT_SANDBOX_IMAGE_REPOSITORY,
  SANDBOX_ORCHESTRATOR_CONNECTOR,
  envSecretKey,
  mergeOrchestratorSecrets,
  orchestratorSettingsOfRow,
  orchestratorTemplateEnv,
  orchestratorViewOfRow,
  parseOrchestratorInput,
  type AzureSandboxSettings,
  type DockerSandboxSettings,
  type OrchestratorInput,
  type OrchestratorView,
  type SandboxOrchestratorSettings,
  type SandboxProviderKind,
} from './orchestrator-config';

export interface WireSandboxFile {
  id: string;
  filename: string;
  contentType: string | null;
  sizeBytes: number;
  source: string;
  batchId: string | null;
  createdAt: string;
  expiresAt: string;
}

export type SandboxClientError =
  /** invariant: SANDBOX_WORKER_URL / _API_KEY are not set. */
  | { kind: 'unconfigured' }
  /** invariant: the worker could not be reached or answered garbage. */
  | { kind: 'unreachable'; message: string }
  /** invariant: the worker refused or failed the operation; `type` is the service tag. */
  | { kind: 'op'; type: string; message: string | undefined; status: number };

export type ClientResult<T> = { ok: true; val: T } | { ok: false; err: SandboxClientError };

export interface SandboxTarget {
  subject: string;
  /**
   * invariant: the scratch space within the subject's (migration 169):
   * `chat:<id>`, `space:<id>`, or '' / absent for the person's own. Staged files
   * are listed and read back only in the scope they were staged in.
   */
  scope?: string;
  /**
   * invariant: which instance assignment the call goes by (routing.ts) when it
   * is not the subject's own. An agent's runs act as the agent's owner (the
   * owner's files, grants and uid) but are served by the instance the AGENT is
   * assigned to (`agent:<id>`), as a code space is by its own.
   *
   * security: never sent to the worker. It decides where a call goes, not whose
   * it is.
   */
  route?: string;
}

const REQUEST_TIMEOUT_MS = 90_000;

function routeOf(target: { subject: string; route?: string; scope?: string }): Promise<string> {
  return sandboxRouteKey(target);
}

async function endpointFor(target: {
  subject: string;
  route?: string;
  scope?: string;
}): Promise<SandboxEndpoint | null> {
  return sandboxEndpointFor(await routeOf(target), undefined, target.subject);
}

/** why: the route is the client's business alone, so the worker never gets it. */
function wireBody(body: unknown): string {
  if (!isRecord(body) || !('route' in body)) return JSON.stringify(body);
  const { route: _route, ...rest } = body;
  return JSON.stringify(rest);
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function optStr(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * invariant: what the worker reports on `/health` (apps/worker-sandbox
 * features.ts). A feature is served only where the worker is able AND the
 * organization has turned it on (org settings, admin → Settings → Sandbox).
 *
 * why: `scripts` is three-valued because the worker may have an interpreter but
 * no way to start a run without a network. Whether such a run is allowed is the
 * organization's `sandboxScriptsAllowNetwork`.
 */
export interface SandboxCapabilities {
  browser: boolean;
  charts: boolean;
  workspaces: boolean;
  services: boolean;
  scripts: 'isolated' | 'network_only' | 'none';
}

const CAPABILITIES_TTL_MS = 60_000;
let capabilitiesCache: { at: number; value: SandboxCapabilities | null } | null = null;
let capabilitiesRefresh: Promise<SandboxCapabilities | null> | null = null;

export function resetSandboxCapabilitiesForTests(): void {
  capabilitiesCache = null;
  capabilitiesRefresh = null;
}

function parseCapabilities(value: unknown): SandboxCapabilities | null {
  if (!isRecord(value) || !isRecord(value.capabilities)) return null;
  const caps = value.capabilities;
  const scripts = caps.scripts;
  return {
    browser: caps.browser === true,
    charts: caps.charts === true,
    workspaces: caps.workspaces === true,
    services: caps.services === true,
    scripts:
      scripts === 'isolated' || scripts === 'network_only' || scripts === 'none' ? scripts : 'none',
  };
}

/** invariant: null when the worker cannot be asked or does not say. */
export async function sbCapabilities(): Promise<SandboxCapabilities | null> {
  const cfg = sandboxConfig();
  if (!cfg) return null;
  try {
    const response = await fetch(`${cfg.url}/health`, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return null;
    return parseCapabilities(await response.json());
  } catch {
    return null;
  }
}

/**
 * why: remembered for a minute so a page or a tool catalog does not ask on every
 * call.
 *
 * invariant: null until the worker has answered once. A caller treats null as
 * "capable" (the worker's own 503 is the backstop), so a worker that is slow to
 * answer withholds nothing.
 */
async function cachedCapabilities(): Promise<SandboxCapabilities | null> {
  const now = Date.now();
  if (capabilitiesCache && now - capabilitiesCache.at < CAPABILITIES_TTL_MS) {
    return capabilitiesCache.value;
  }
  capabilitiesRefresh ??= sbCapabilities()
    .then((value) => {
      capabilitiesCache = { at: Date.now(), value };
      return value;
    })
    .finally(() => {
      capabilitiesRefresh = null;
    });
  return capabilitiesRefresh;
}

/**
 * invariant: each feature is the org's own switch AND the worker's ability, with
 * the worker configured at all. `scriptsNetworkShared` is the one degraded mode:
 * scripts served on the worker's network because it cannot isolate one and the
 * org accepted that. The tool's description and every result say so.
 */
export interface SandboxFeatures {
  browser: boolean;
  charts: boolean;
  workspaces: boolean;
  services: boolean;
  scripts: boolean;
  scriptsNetworkShared: boolean;
}

const NO_FEATURES: SandboxFeatures = {
  browser: false,
  charts: false,
  workspaces: false,
  services: false,
  scripts: false,
  scriptsNetworkShared: false,
};

export async function sandboxFeatures(): Promise<SandboxFeatures> {
  if (!sandboxConfig()) return NO_FEATURES;
  const settings = await getOrgSettings();
  // security: a settings outage opens nothing: closed, never open.
  if (!settings.ok) return NO_FEATURES;
  const org = settings.val;
  // why: nothing on means nothing to serve, so the worker is not asked what it
  // can do.
  if (
    !org.sandboxBrowserEnabled &&
    !org.sandboxChartsEnabled &&
    !org.sandboxWorkspacesEnabled &&
    !org.sandboxScriptsEnabled
  ) {
    return NO_FEATURES;
  }
  const caps = await cachedCapabilities();
  const browser = org.sandboxBrowserEnabled && (caps?.browser ?? true);
  const charts = org.sandboxChartsEnabled && (caps?.charts ?? true);
  const workspaces = org.sandboxWorkspacesEnabled && (caps?.workspaces ?? true);
  const services = workspaces && org.sandboxServicesEnabled && (caps?.services ?? true);
  const scriptsCapability = caps?.scripts ?? 'isolated';
  const scripts =
    org.sandboxScriptsEnabled &&
    (scriptsCapability === 'isolated' ||
      (scriptsCapability === 'network_only' && org.sandboxScriptsAllowNetwork));
  return {
    browser,
    charts,
    workspaces,
    services,
    scripts,
    scriptsNetworkShared: scripts && scriptsCapability === 'network_only',
  };
}

export async function sandboxBrowserEnabled(): Promise<boolean> {
  return (await sandboxFeatures()).browser;
}

export async function sandboxChartsEnabled(): Promise<boolean> {
  return (await sandboxFeatures()).charts;
}

export async function sandboxWorkspacesEnabled(): Promise<boolean> {
  return (await sandboxFeatures()).workspaces;
}

/** invariant: needs workspaces. */
export async function sandboxServicesEnabled(): Promise<boolean> {
  return (await sandboxFeatures()).services;
}

export async function sandboxScriptsServed(): Promise<boolean> {
  return (await sandboxFeatures()).scripts;
}

function unreachable(message: string): { ok: false; err: SandboxClientError } {
  return { ok: false, err: { kind: 'unreachable', message } };
}

async function opFailure(response: Response): Promise<{ ok: false; err: SandboxClientError }> {
  let type = 'internal';
  let message: string | undefined;
  try {
    const parsed: unknown = await response.json();
    if (isRecord(parsed) && isRecord(parsed.error)) {
      type = str(parsed.error.type) || 'internal';
      message = optStr(parsed.error.message);
    }
  } catch {
    // why: a non-JSON failure body keeps the generic tag.
  }
  return { ok: false, err: { kind: 'op', type, message, status: response.status } };
}

/**
 * why: a worker restarting (a deploy, a crash and its restart) refuses or resets
 * connections for a few seconds and answers 503 `shutting_down` while it drains.
 * A read made in that window would otherwise reach the model as "could not be
 * reached" and cost it a turn to try again. The delays add up to about seven
 * seconds, a container restart's worth.
 *
 * invariant: only a call the caller says is safe to repeat (`retry`) is retried:
 * a read, never a command or a write, which may have started before the
 * connection dropped.
 */
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000];
let retryDelay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function setRetryDelayForTests(delay: ((ms: number) => Promise<void>) | null): void {
  retryDelay = delay ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
}

const CONNECTION_FAILURE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'EAI_AGAIN',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/**
 * invariant: a fetch that never reached the worker's handler: refused, reset, or
 * the socket gone. Not a timeout: that request may be running.
 */
export function isConnectionFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return false;
  const cause: { code?: unknown } | undefined =
    typeof error.cause === 'object' && error.cause !== null ? error.cause : undefined;
  if (typeof cause?.code === 'string' && CONNECTION_FAILURE_CODES.has(cause.code)) return true;
  return [...CONNECTION_FAILURE_CODES].some((code) => error.message.includes(code));
}

async function callOp(
  op: string,
  body: unknown,
  options: { retry?: boolean } = {}
): Promise<ClientResult<Response>> {
  const subject =
    isRecord(body) && typeof body.subject === 'string'
      ? await sandboxRouteKey({
          subject: body.subject,
          route: typeof body.route === 'string' ? body.route : null,
          scope: typeof body.scope === 'string' ? body.scope : null,
        })
      : isRecord(body) && typeof body.route === 'string' && body.route
        ? body.route
        : null;
  const cfg = await sandboxEndpointFor(
    subject,
    undefined,
    isRecord(body) && typeof body.subject === 'string' ? body.subject : null
  );
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  for (let attempt = 0; ; attempt += 1) {
    const delay = RETRY_DELAYS_MS[attempt];
    const mayRetry = options.retry === true && delay !== undefined;
    let response: Response;
    try {
      response = await fetch(`${cfg.url}/v1/${op}`, {
        method: 'POST',
        headers: { ...sandboxAuthHeaders(cfg), 'content-type': 'application/json' },
        body: wireBody(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      // why: the caller's instance did not answer, so the next call looks again
      // at where they are assigned, in case it has gone for good.
      if (isConnectionFailure(error)) forgetSandboxEndpoint(subject);
      if (mayRetry && isConnectionFailure(error)) {
        await retryDelay(delay);
        continue;
      }
      return unreachable(error instanceof Error ? error.message : String(error));
    }
    if (!response.ok) {
      const failure = await opFailure(response);
      if (mayRetry && failure.err.kind === 'op' && failure.err.type === 'shutting_down') {
        await retryDelay(delay);
        continue;
      }
      return failure;
    }
    return { ok: true, val: response };
  }
}

async function callJson(
  op: string,
  body: unknown,
  options: { retry?: boolean } = {}
): Promise<ClientResult<unknown>> {
  const called = await callOp(op, body, options);
  if (!called.ok) return called;
  try {
    return { ok: true, val: await called.val.json() };
  } catch {
    return unreachable('The sandbox service answered an unreadable response.');
  }
}

function malformed<T>(): ClientResult<T> {
  return {
    ok: false,
    err: { kind: 'unreachable', message: 'The sandbox service answered an unexpected shape.' },
  };
}

function fileOf(value: unknown): WireSandboxFile | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  const filename = str(value.filename);
  const createdAt = str(value.createdAt);
  const expiresAt = str(value.expiresAt);
  if (!id || !filename || !createdAt || !expiresAt) return null;
  return {
    id,
    filename,
    contentType: optStr(value.contentType) ?? null,
    sizeBytes: typeof value.sizeBytes === 'number' ? value.sizeBytes : 0,
    source: str(value.source),
    batchId: optStr(value.batchId) ?? null,
    createdAt,
    expiresAt,
  };
}

export async function sbFetchUrl(
  target: SandboxTarget,
  input: { url: string; filename: string; contentType?: string; batchId?: string }
): Promise<ClientResult<WireSandboxFile>> {
  const result = await callJson('fetch', { ...target, ...input });
  if (!result.ok) return result;
  const file = fileOf(result.val);
  return file ? { ok: true, val: file } : malformed();
}

export async function sbListFiles(
  target: SandboxTarget,
  batchId?: string
): Promise<ClientResult<WireSandboxFile[]>> {
  const result = await callJson('list', { ...target, ...(batchId ? { batchId } : {}) });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || !Array.isArray(value.files)) return malformed();
  const files: WireSandboxFile[] = [];
  for (const raw of value.files) {
    const file = fileOf(raw);
    if (!file) return malformed();
    files.push(file);
  }
  return { ok: true, val: files };
}

export async function sbStatFile(
  target: SandboxTarget,
  fileId: string
): Promise<ClientResult<{ id: string; filename: string; contentType: string | null }>> {
  const result = await callJson('stat', { ...target, fileId });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  const id = str(value.id);
  const filename = str(value.filename);
  if (!id || !filename) return malformed();
  return { ok: true, val: { id, filename, contentType: optStr(value.contentType) ?? null } };
}

export interface SandboxFileBytes {
  filename: string;
  contentType: string | null;
  bytes: Uint8Array;
}

export async function sbReadFile(
  target: SandboxTarget,
  fileId: string
): Promise<ClientResult<SandboxFileBytes>> {
  const called = await callOp('read', { ...target, fileId });
  if (!called.ok) return called;
  try {
    const filenameHeader = called.val.headers.get('x-sandbox-filename');
    const filename = filenameHeader ? decodeURIComponent(filenameHeader) : 'file';
    const contentType = called.val.headers.get('content-type');
    const bytes = new Uint8Array(await called.val.arrayBuffer());
    return { ok: true, val: { filename, contentType, bytes } };
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
}

export async function sbWriteFile(
  target: SandboxTarget,
  input: { filename: string; contentType?: string; source?: string; batchId?: string },
  bytes: Uint8Array
): Promise<ClientResult<WireSandboxFile>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  const query = new URLSearchParams({
    subject: target.subject,
    ...(target.scope ? { scope: target.scope } : {}),
    filename: input.filename,
    ...(input.contentType ? { contentType: input.contentType } : {}),
    ...(input.source ? { source: input.source } : {}),
    ...(input.batchId ? { batchId: input.batchId } : {}),
  });
  // vendor: BodyInit does not accept a view over a possibly-shared buffer, so
  // the bytes are copied into a plain ArrayBuffer. The copy is bounded by the
  // org's upload cap.
  const payload = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(payload).set(bytes);
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/v1/write?${query.toString()}`, {
      method: 'POST',
      headers: { ...sandboxAuthHeaders(cfg), 'content-type': 'application/octet-stream' },
      body: payload,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  try {
    const parsed: unknown = await response.json();
    const file = fileOf(parsed);
    return file ? { ok: true, val: file } : malformed();
  } catch {
    return malformed();
  }
}

export async function sbDeleteFile(
  target: SandboxTarget,
  fileId: string
): Promise<ClientResult<{ id: string }>> {
  const result = await callJson('delete', { ...target, fileId });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || !value.deleted) return malformed();
  return { ok: true, val: { id: str(value.id) } };
}

export interface WireBrowserPage {
  url: string;
  title: string;
  /** invariant: headings, text, and [eN]-ref'd interactive elements. */
  snapshot: string;
  truncated: boolean;
}

function browserPageOf(value: unknown): WireBrowserPage | null {
  if (!isRecord(value)) return null;
  const url = str(value.url);
  const snapshot = str(value.snapshot);
  if (!url || typeof value.snapshot !== 'string') return null;
  return { url, title: str(value.title), snapshot, truncated: value.truncated === true };
}

async function browserPageCall(
  op: string,
  target: SandboxTarget,
  input: Record<string, unknown>
): Promise<ClientResult<WireBrowserPage>> {
  const result = await callJson(`browser/${op}`, { ...target, ...input });
  if (!result.ok) return result;
  const page = browserPageOf(result.val);
  return page ? { ok: true, val: page } : malformed();
}

export async function sbBrowserStatus(): Promise<
  ClientResult<{ enabled: boolean; sessions: number }>
> {
  const result = await callJson('browser/status', {});
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || typeof value.enabled !== 'boolean') return malformed();
  return {
    ok: true,
    val: {
      enabled: value.enabled,
      sessions: typeof value.sessions === 'number' ? value.sessions : 0,
    },
  };
}

export function sbBrowserNavigate(
  target: SandboxTarget,
  input: { url: string; maxChars?: number }
): Promise<ClientResult<WireBrowserPage>> {
  return browserPageCall('navigate', target, input);
}

export function sbBrowserSnapshot(
  target: SandboxTarget,
  input: { maxChars?: number } = {}
): Promise<ClientResult<WireBrowserPage>> {
  return browserPageCall('snapshot', target, input);
}

export function sbBrowserClick(
  target: SandboxTarget,
  input: { ref: string; maxChars?: number }
): Promise<ClientResult<WireBrowserPage>> {
  return browserPageCall('click', target, input);
}

/** security: names which stored secret and which field, never a value. */
export interface WireSecretRef {
  name: string;
  field: string;
}

export function sbBrowserType(
  target: SandboxTarget,
  input: { ref: string; text?: string; secret?: WireSecretRef; submit?: boolean; maxChars?: number }
): Promise<ClientResult<WireBrowserPage>> {
  return browserPageCall('type', target, input);
}

export function sbBrowserSelect(
  target: SandboxTarget,
  input: { ref: string; values: string[]; maxChars?: number }
): Promise<ClientResult<WireBrowserPage>> {
  return browserPageCall('select', target, input);
}

export function sbBrowserPress(
  target: SandboxTarget,
  input: { key: string; maxChars?: number }
): Promise<ClientResult<WireBrowserPage>> {
  return browserPageCall('press', target, input);
}

export function sbBrowserScroll(
  target: SandboxTarget,
  input: { ref?: string; direction?: 'up' | 'down'; amount?: number; maxChars?: number } = {}
): Promise<ClientResult<WireBrowserPage>> {
  return browserPageCall('scroll', target, input);
}

export function sbBrowserBack(
  target: SandboxTarget,
  input: { maxChars?: number } = {}
): Promise<ClientResult<WireBrowserPage>> {
  return browserPageCall('back', target, input);
}

/**
 * why: the same shape @renkei/connector-sandbox's `BrowserStep` validates on the
 * worker, spelled out here so this package needs no import for it.
 */
export type WireBrowserStep =
  | { kind: 'navigate'; url: string }
  | { kind: 'click'; ref: string }
  | { kind: 'type'; ref: string; text?: string; secret?: WireSecretRef; submit?: boolean }
  | { kind: 'select'; ref: string; values: string[] }
  | { kind: 'press'; key: string }
  | { kind: 'scroll'; ref?: string; direction?: 'up' | 'down'; amount?: number }
  | { kind: 'wait'; ms?: number; text?: string }
  | { kind: 'back' };

export interface WireBrowserRun {
  completed: number;
  page: WireBrowserPage | null;
  failed: { index: number; kind: string; type: string; message: string } | null;
}

export async function sbBrowserRun(
  target: SandboxTarget,
  input: { steps: WireBrowserStep[]; maxChars?: number }
): Promise<ClientResult<WireBrowserRun>> {
  const result = await callJson('browser/run', { ...target, ...input });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || typeof value.completed !== 'number') return malformed();
  const page = value.page === null || value.page === undefined ? null : browserPageOf(value.page);
  if (value.page && !page) return malformed();
  let failed: WireBrowserRun['failed'] = null;
  if (isRecord(value.failed)) {
    if (typeof value.failed.index !== 'number') return malformed();
    failed = {
      index: value.failed.index,
      kind: str(value.failed.kind),
      type: str(value.failed.type) || 'action_failed',
      message: str(value.failed.message),
    };
  }
  return { ok: true, val: { completed: value.completed, page, failed } };
}

export async function sbBrowserScreenshot(
  target: SandboxTarget,
  input: { fullPage?: boolean; filename?: string } = {}
): Promise<ClientResult<{ file: WireSandboxFile; url: string; title: string }>> {
  const result = await callJson('browser/screenshot', { ...target, ...input });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  const file = fileOf(value.file);
  if (!file) return malformed();
  return { ok: true, val: { file, url: str(value.url), title: str(value.title) } };
}

export async function sbBrowserClose(
  target: SandboxTarget
): Promise<ClientResult<{ closed: boolean }>> {
  const result = await callJson('browser/close', { ...target });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || typeof value.closed !== 'boolean') return malformed();
  return { ok: true, val: { closed: value.closed } };
}

/** security: never a value, never the passphrase. */
export interface WireSandboxSecret {
  id: string;
  name: string;
  fields: string[];
  hosts: string[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  /** invariant: ISO time the worker's in-memory key lapses; null when locked. */
  unlockedUntil: string | null;
}

function secretOf(value: unknown): WireSandboxSecret | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  const name = str(value.name);
  const createdAt = str(value.createdAt);
  const expiresAt = str(value.expiresAt);
  if (!id || !name || !createdAt || !expiresAt) return null;
  const list = (raw: unknown) =>
    Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === 'string') : [];
  return {
    id,
    name,
    fields: list(value.fields),
    hosts: list(value.hosts),
    createdAt,
    expiresAt,
    lastUsedAt: optStr(value.lastUsedAt) ?? null,
    unlockedUntil: optStr(value.unlockedUntil) ?? null,
  };
}

async function secretCall(
  op: string,
  target: SandboxTarget,
  input: Record<string, unknown>
): Promise<ClientResult<WireSandboxSecret>> {
  const result = await callJson(`secrets/${op}`, { ...target, ...input });
  if (!result.ok) return result;
  const value = result.val;
  const secret = isRecord(value) ? secretOf(value.secret) : null;
  return secret ? { ok: true, val: secret } : malformed();
}

/**
 * security: the passphrase is optional. Absent, the worker generates one and
 * returns it HERE, once, the only time any Renkei response ever carries it. The
 * values travel to the worker over the internal seam and nowhere else.
 */
export async function sbSecretCreate(
  target: SandboxTarget,
  input: {
    name: string;
    fields: Record<string, string>;
    hosts: string[];
    passphrase?: string;
    unlockMs?: number;
    ttlMs?: number;
  }
): Promise<ClientResult<{ secret: WireSandboxSecret; passphrase: string | null }>> {
  const result = await callJson('secrets/create', { ...target, ...input });
  if (!result.ok) return result;
  const value = result.val;
  const secret = isRecord(value) ? secretOf(value.secret) : null;
  if (!secret || !isRecord(value)) return malformed();
  return { ok: true, val: { secret, passphrase: optStr(value.passphrase) ?? null } };
}

export async function sbSecretsList(
  target: SandboxTarget
): Promise<ClientResult<WireSandboxSecret[]>> {
  const result = await callJson('secrets/list', { ...target });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || !Array.isArray(value.secrets)) return malformed();
  const secrets: WireSandboxSecret[] = [];
  for (const raw of value.secrets) {
    const secret = secretOf(raw);
    if (!secret) return malformed();
    secrets.push(secret);
  }
  return { ok: true, val: secrets };
}

export function sbSecretUnlock(
  target: SandboxTarget,
  input: { id: string; passphrase: string; unlockMs?: number }
): Promise<ClientResult<WireSandboxSecret>> {
  return secretCall('unlock', target, input);
}

export function sbSecretLock(
  target: SandboxTarget,
  id: string
): Promise<ClientResult<WireSandboxSecret>> {
  return secretCall('lock', target, { id });
}

export async function sbSecretRevoke(
  target: SandboxTarget,
  id: string
): Promise<ClientResult<{ id: string; name: string }>> {
  const result = await callJson('secrets/revoke', { ...target, id });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || !value.revoked) return malformed();
  return { ok: true, val: { id: str(value.id), name: str(value.name) } };
}

/** invariant: dates are ISO strings. */
export interface WireWorkspace {
  id: string;
  provider: string;
  repoFullName: string;
  /** invariant: the base clone a worktree hangs off; null for a clone. */
  parentId: string | null;
  branch: string;
  status: 'cloning' | 'ready' | 'failed';
  error: string | null;
  sizeBytes: number;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  /**
   * why: the worker instance that answered, when it says. Two of them behind one
   * address is a deployment fault this makes visible.
   */
  worker: string | null;
}

function workspaceOf(value: unknown): WireWorkspace | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  const repoFullName = str(value.repoFullName);
  const status = str(value.status);
  if (!id || !repoFullName || (status !== 'cloning' && status !== 'ready' && status !== 'failed')) {
    return null;
  }
  return {
    id,
    provider: str(value.provider),
    repoFullName,
    parentId: optStr(value.parentId) ?? null,
    branch: str(value.branch),
    status,
    error: optStr(value.error) ?? null,
    sizeBytes: typeof value.sizeBytes === 'number' ? value.sizeBytes : 0,
    createdAt: str(value.createdAt),
    lastUsedAt: str(value.lastUsedAt),
    expiresAt: str(value.expiresAt),
    worker: optStr(value.worker) ?? null,
  };
}

/**
 * invariant: only verbs that read are retried through a worker restart (see
 * callOp). A write, an edit, a command or git runs once: repeating it after a
 * dropped connection could do it twice.
 */
const RETRIED_WORKSPACE_READS = new Set([
  'get',
  'list',
  'ls',
  'find',
  'grep',
  'read',
  'git-status',
  'git-diff',
  'git-show',
  'git-log',
]);

async function workspaceCall(
  op: string,
  target: SandboxTarget,
  input: Record<string, unknown>
): Promise<ClientResult<unknown>> {
  return callJson(
    `workspaces/${op}`,
    { ...target, ...input },
    { retry: RETRIED_WORKSPACE_READS.has(op) }
  );
}

/**
 * invariant: `sbWorkspaceClone` is answered at once with the row in `cloning`.
 * The clone itself runs on the worker, and `sbWorkspaceGet`/`sbWorkspaceList`
 * report when it is `ready` (or `failed`, with why).
 *
 * security: its `gitProxy` is a delegate ticket the web app asked for on the
 * person's behalf; the sandbox holds no credential
 * (docs/delegate-key-design.md).
 */
/**
 * invariant: where a workspace's git goes instead of its host for one operation:
 * the delegate's git proxy, `url.<base>.insteadOf = <insteadOf>` in git's terms
 * (docs/delegate-key-design.md).
 *
 * security: the worker sets exactly that for the one git process and keeps
 * nothing.
 */
export interface GitProxy {
  base: string;
  insteadOf: string;
}

export async function sbWorkspaceClone(
  target: SandboxTarget,
  input: {
    provider: string;
    repoFullName: string;
    branch?: string;
    depth?: number;
    /**
     * invariant: directories kept in a sparse, cone-mode checkout; absent means
     * all of the tree.
     */
    sparsePaths?: string[];
    cloneUrl: string;
    gitProxy: GitProxy;
  }
): Promise<ClientResult<WireWorkspace>> {
  const result = await workspaceCall('clone', target, input);
  if (!result.ok) return result;
  const workspace = isRecord(result.val) ? workspaceOf(result.val.workspace) : null;
  return workspace ? { ok: true, val: workspace } : malformed();
}

/**
 * invariant: one worktree per chat working in a code space, on a new branch of
 * its own. Asked again for the same branch it answers the worktree it already
 * made. With a git proxy the remote is fetched first so the branch starts where
 * the remote is now; with `startLocal` it starts at that local branch's last
 * commit instead (a sub-agent's worktree, off the chat's own branch).
 */
export async function sbWorkspaceWorktree(
  target: SandboxTarget,
  input: {
    baseId: string;
    branch: string;
    startBranch?: string;
    startLocal?: string;
    gitProxy?: GitProxy;
  }
): Promise<ClientResult<WireWorkspace>> {
  const result = await workspaceCall('worktree', target, input);
  if (!result.ok) return result;
  const workspace = isRecord(result.val) ? workspaceOf(result.val.workspace) : null;
  return workspace ? { ok: true, val: workspace } : malformed();
}

export async function sbWorkspaceList(
  target: SandboxTarget
): Promise<ClientResult<WireWorkspace[]>> {
  const result = await workspaceCall('list', target, {});
  if (!result.ok) return result;
  if (!isRecord(result.val) || !Array.isArray(result.val.workspaces)) return malformed();
  const workspaces: WireWorkspace[] = [];
  for (const raw of result.val.workspaces) {
    const workspace = workspaceOf(raw);
    if (!workspace) return malformed();
    workspaces.push(workspace);
  }
  return { ok: true, val: workspaces };
}

export async function sbWorkspaceGet(
  target: SandboxTarget,
  id: string
): Promise<ClientResult<WireWorkspace>> {
  const result = await workspaceCall('get', target, { id });
  if (!result.ok) return result;
  const workspace = isRecord(result.val) ? workspaceOf(result.val.workspace) : null;
  return workspace ? { ok: true, val: workspace } : malformed();
}

export async function sbWorkspaceDelete(
  target: SandboxTarget,
  id: string
): Promise<ClientResult<{ id: string; repoFullName: string }>> {
  const result = await workspaceCall('delete', target, { id });
  if (!result.ok) return result;
  if (!isRecord(result.val) || !result.val.deleted) return malformed();
  return { ok: true, val: { id: str(result.val.id), repoFullName: str(result.val.repoFullName) } };
}

export interface WireFileEntry {
  path: string;
  kind: 'file' | 'dir' | 'link' | 'other';
  sizeBytes: number | null;
  ignored: boolean;
}

export async function sbWorkspaceLs(
  target: SandboxTarget,
  input: { id: string; path?: string }
): Promise<ClientResult<{ path: string; entries: WireFileEntry[] }>> {
  const result = await workspaceCall('ls', target, input);
  if (!result.ok) return result;
  if (!isRecord(result.val) || !Array.isArray(result.val.entries)) return malformed();
  const entries: WireFileEntry[] = [];
  for (const raw of result.val.entries) {
    if (!isRecord(raw)) return malformed();
    const kind = str(raw.kind);
    entries.push({
      path: str(raw.path),
      kind: kind === 'file' || kind === 'dir' || kind === 'link' ? kind : 'other',
      sizeBytes: typeof raw.sizeBytes === 'number' ? raw.sizeBytes : null,
      ignored: raw.ignored === true,
    });
  }
  return { ok: true, val: { path: str(result.val.path), entries } };
}

/** why: a zip of a big tree takes a while. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

export interface WireWorkspaceDownload {
  /** invariant: a file's own bytes, or a folder as a zip. */
  kind: 'file' | 'dir';
  contentType: string;
  /** invariant: known for a file; a zip streams without one. */
  sizeBytes: number | null;
  body: ReadableStream<Uint8Array> | null;
}

/**
 * invariant: `path` '' is the whole checkout; a folder comes as a zip, streamed
 * from the worker as it is made.
 *
 * why: its own fetch rather than `callOp`, because the usual request timeout
 * would cut a long zip short.
 */
export async function sbWorkspaceDownload(
  target: SandboxTarget,
  input: { id: string; path: string }
): Promise<ClientResult<WireWorkspaceDownload>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/v1/workspaces/download`, {
      method: 'POST',
      headers: { ...sandboxAuthHeaders(cfg), 'content-type': 'application/json' },
      body: wireBody({ ...target, ...input }),
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  const length = Number(response.headers.get('content-length') ?? '');
  return {
    ok: true,
    val: {
      kind: response.headers.get('x-sandbox-kind') === 'file' ? 'file' : 'dir',
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
      sizeBytes: Number.isFinite(length) && length > 0 ? length : null,
      body: response.body,
    },
  };
}

export async function sbWorkspaceFind(
  target: SandboxTarget,
  input: { id: string; glob?: string; max?: number }
): Promise<ClientResult<{ paths: string[]; truncated: boolean }>> {
  const result = await workspaceCall('find', target, input);
  if (!result.ok) return result;
  if (!isRecord(result.val) || !Array.isArray(result.val.paths)) return malformed();
  return {
    ok: true,
    val: {
      paths: result.val.paths.filter((entry): entry is string => typeof entry === 'string'),
      truncated: result.val.truncated === true,
    },
  };
}

export interface WireGrepMatch {
  path: string;
  line: number;
  text: string;
}

export async function sbWorkspaceGrep(
  target: SandboxTarget,
  input: {
    id: string;
    pattern: string;
    path?: string;
    glob?: string;
    caseInsensitive?: boolean;
    fixedStrings?: boolean;
    max?: number;
  }
): Promise<ClientResult<{ matches: WireGrepMatch[]; truncated: boolean }>> {
  const result = await workspaceCall('grep', target, input);
  if (!result.ok) return result;
  if (!isRecord(result.val) || !Array.isArray(result.val.matches)) return malformed();
  const matches: WireGrepMatch[] = [];
  for (const raw of result.val.matches) {
    if (!isRecord(raw)) return malformed();
    matches.push({
      path: str(raw.path),
      line: typeof raw.line === 'number' ? raw.line : 0,
      text: str(raw.text),
    });
  }
  return { ok: true, val: { matches, truncated: result.val.truncated === true } };
}

export interface WireFileText {
  path: string;
  text: string;
  sizeBytes: number;
  totalLines: number;
  startLine: number;
  endLine: number;
}

export async function sbWorkspaceRead(
  target: SandboxTarget,
  input: { id: string; path: string; startLine?: number; maxLines?: number }
): Promise<ClientResult<WireFileText>> {
  const result = await workspaceCall('read', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || typeof value.text !== 'string') return malformed();
  const num = (raw: unknown) => (typeof raw === 'number' ? raw : 0);
  return {
    ok: true,
    val: {
      path: str(value.path),
      text: value.text,
      sizeBytes: num(value.sizeBytes),
      totalLines: num(value.totalLines),
      startLine: num(value.startLine),
      endLine: num(value.endLine),
    },
  };
}

export async function sbWorkspaceWrite(
  target: SandboxTarget,
  input: { id: string; path: string; content: string }
): Promise<ClientResult<{ path: string; created: boolean; sizeBytes: number }>> {
  const result = await workspaceCall('write', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return {
    ok: true,
    val: {
      path: str(value.path),
      created: value.created === true,
      sizeBytes: typeof value.sizeBytes === 'number' ? value.sizeBytes : 0,
    },
  };
}

/** invariant: mkdir -p semantics. */
export async function sbWorkspaceMkdir(
  target: SandboxTarget,
  input: { id: string; path: string }
): Promise<ClientResult<{ path: string; created: boolean }>> {
  const result = await workspaceCall('mkdir', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return {
    ok: true,
    val: { path: str(value.path), created: value.created === true },
  };
}

export interface WireUploadPart {
  /** invariant: how much of the file the checkout's upload holds now. */
  offset: number;
  /** invariant: the file is whole and in the checkout. */
  done: boolean;
  /**
   * invariant: the piece did not start where the upload is and was not written;
   * `offset` says where the next one starts.
   */
  moved: boolean;
  created?: boolean;
}

/**
 * invariant: drops only what has arrived of an upload in pieces to `path`; the
 * checkout's files are not touched.
 */
export async function sbWorkspaceUploadCancel(
  target: SandboxTarget,
  input: { id: string; path: string }
): Promise<ClientResult<void>> {
  const result = await workspaceCall('upload-cancel', target, input);
  return result.ok ? { ok: true, val: undefined } : result;
}

/** why: a piece is streamed, and a slow sender is not a dead one. */
const UPLOAD_PART_TIMEOUT_MS = 10 * 60_000;

/**
 * invariant: `body` is passed on as it arrives, never held. `total` is the
 * file's size; the piece that reaches it moves the file into the checkout. The
 * worker's count of what has arrived is the truth: a piece that starts elsewhere
 * comes back `moved` with where to carry on.
 */
export async function sbWorkspaceUploadPart(
  target: SandboxTarget,
  input: {
    id: string;
    path: string;
    offset: number;
    total: number;
    body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>;
  }
): Promise<ClientResult<WireUploadPart>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  const query = new URLSearchParams({
    subject: target.subject,
    id: input.id,
    path: input.path,
    offset: String(input.offset),
    total: String(input.total),
  });
  let response: Response;
  try {
    const init: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: { ...sandboxAuthHeaders(cfg), 'content-type': 'application/octet-stream' },
      body: input.body,
      // vendor: a streamed body is sent as it is read, and Node asks for this to
      // be said.
      duplex: 'half',
      signal: AbortSignal.timeout(UPLOAD_PART_TIMEOUT_MS),
    };
    response = await fetch(`${cfg.url}/v1/workspaces/upload-part?${query.toString()}`, init);
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok && response.status !== 409) return opFailure(response);
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    return unreachable('The sandbox service answered an unreadable response.');
  }
  if (!isRecord(value) || typeof value.offset !== 'number') {
    // why: a 409 that is not about the offset (the checkout is still cloning) is
    // a refusal like any other.
    if (response.status === 409 && isRecord(value) && isRecord(value.error)) {
      return {
        ok: false,
        err: {
          kind: 'op',
          type: str(value.error.type) || 'internal',
          message: optStr(value.error.message),
          status: 409,
        },
      };
    }
    return malformed();
  }
  return {
    ok: true,
    val: {
      offset: value.offset,
      done: value.done === true,
      moved: response.status === 409,
      ...(typeof value.created === 'boolean' ? { created: value.created } : {}),
    },
  };
}

/**
 * invariant: a person's gesture from the space page, not the model's. The body
 * is the file; the target, the workspace and the destination path ride the query
 * string.
 */
export async function sbWorkspaceUpload(
  target: SandboxTarget,
  input: { id: string; path: string; bytes: Uint8Array<ArrayBuffer> }
): Promise<ClientResult<{ path: string; created: boolean; sizeBytes: number }>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  const query = new URLSearchParams({
    subject: target.subject,
    id: input.id,
    path: input.path,
  });
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/v1/workspaces/upload?${query.toString()}`, {
      method: 'POST',
      headers: { ...sandboxAuthHeaders(cfg), 'content-type': 'application/octet-stream' },
      body: input.bytes,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    return unreachable('The sandbox service answered an unreadable response.');
  }
  if (!isRecord(value)) return malformed();
  return {
    ok: true,
    val: {
      path: str(value.path),
      created: value.created === true,
      sizeBytes: typeof value.sizeBytes === 'number' ? value.sizeBytes : 0,
    },
  };
}

export async function sbWorkspaceEdit(
  target: SandboxTarget,
  input: { id: string; path: string; oldText: string; newText: string; replaceAll?: boolean }
): Promise<ClientResult<{ path: string; replacements: number }>> {
  const result = await workspaceCall('edit', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return {
    ok: true,
    val: {
      path: str(value.path),
      replacements: typeof value.replacements === 'number' ? value.replacements : 0,
    },
  };
}

/** invariant: a folder is removed recursively. */
export async function sbWorkspaceRemove(
  target: SandboxTarget,
  input: { id: string; path: string }
): Promise<ClientResult<{ path: string; deleted: boolean }>> {
  const result = await workspaceCall('rm', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return {
    ok: true,
    val: { path: str(value.path), deleted: value.deleted === true },
  };
}

export async function sbWorkspaceMove(
  target: SandboxTarget,
  input: { id: string; from: string; to: string }
): Promise<ClientResult<{ from: string; to: string }>> {
  const result = await workspaceCall('mv', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return {
    ok: true,
    val: { from: str(value.from), to: str(value.to) },
  };
}

export interface WireExecResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /**
   * invariant: the worker was stopped (a restart, a deploy) while the command
   * ran and killed it: not finished, run it again.
   */
  interrupted: boolean;
  truncated: boolean;
  durationMs: number;
  timeoutMs: number;
  sizeBytes: number;
  /**
   * invariant: variables whose sealed value no longer opens, named so the person
   * can re-enter them.
   */
  unreadableEnv: string[];
}

/** invariant: a long command needs its own timeout, up to the worker's ceiling. */
export async function sbWorkspaceExec(
  target: SandboxTarget,
  input: { id: string; command: string; timeoutMs?: number },
  options: {
    /**
     * why: ends the call early when a chat turn stopped while the command ran.
     * Dropping the connection is what tells the worker to kill the command
     * (workspace-endpoints.ts watches for it), so the process does not run on
     * after the person said stop.
     */
    signal?: AbortSignal;
  } = {}
): Promise<ClientResult<WireExecResult>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  // why: the client waits a little beyond the command's own limit, because the
  // worker kills the process at timeoutMs and still has to answer.
  const wait = Math.min(15 * 60_000, (input.timeoutMs ?? 2 * 60_000) + 30_000);
  const timeout = AbortSignal.timeout(wait);
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/v1/workspaces/exec`, {
      method: 'POST',
      headers: { ...sandboxAuthHeaders(cfg), 'content-type': 'application/json' },
      body: wireBody({ ...target, ...input }),
      signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
    });
  } catch (error) {
    if (options.signal?.aborted) return unreachable('The command was stopped.');
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    return unreachable('The sandbox service answered an unreadable response.');
  }
  if (!isRecord(value) || typeof value.stdout !== 'string' || typeof value.stderr !== 'string') {
    return malformed();
  }
  const num = (raw: unknown) => (typeof raw === 'number' ? raw : 0);
  return {
    ok: true,
    val: {
      exitCode: typeof value.exitCode === 'number' ? value.exitCode : null,
      signal: optStr(value.signal) ?? null,
      stdout: value.stdout,
      stderr: value.stderr,
      timedOut: value.timedOut === true,
      interrupted: value.interrupted === true,
      truncated: value.truncated === true,
      durationMs: num(value.durationMs),
      timeoutMs: num(value.timeoutMs),
      sizeBytes: num(value.sizeBytes),
      unreadableEnv: Array.isArray(value.unreadableEnv)
        ? value.unreadableEnv.filter((entry): entry is string => typeof entry === 'string')
        : [],
    },
  };
}

/** invariant: an operation git has left half-done in the checkout. */
export type WireGitOperation = 'rebase' | 'merge' | 'cherry-pick' | 'revert';

function gitOperationOf(value: unknown): WireGitOperation | null {
  return value === 'rebase' || value === 'merge' || value === 'cherry-pick' || value === 'revert'
    ? value
    : null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

/**
 * vendor: the worker runs `git status --porcelain=v1 --branch`, whose first line
 * is always `## <branch>...`, on a clean tree too. So the status text itself is
 * never empty and cannot be the test of whether anything is uncommitted.
 *
 * invariant: answers the lines without the branch header: '' for a clean tree.
 */
export function workingTreeChanges(status: string): string {
  return status
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.startsWith('## '))
    .join('\n');
}

export async function sbWorkspaceGitStatus(
  target: SandboxTarget,
  input: { id: string; diff?: boolean; log?: number }
): Promise<
  ClientResult<{
    branch: string;
    /**
     * invariant: `git status --porcelain=v1 --branch` as git printed it: never
     * empty, the branch line is always there.
     */
    status: string;
    /**
     * invariant: the changed files' lines alone (`workingTreeChanges`): '' when
     * nothing is uncommitted.
     */
    changes: string;
    diff?: string;
    diffStat?: string;
    log?: string;
    /**
     * invariant: null when nothing is half-done, and on an older worker's
     * answer, which does not say.
     */
    inProgress: WireGitOperation | null;
    conflicts: string[];
  }>
> {
  const result = await workspaceCall('git-status', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return {
    ok: true,
    val: {
      branch: str(value.branch),
      status: str(value.status),
      changes: workingTreeChanges(str(value.status)),
      inProgress: gitOperationOf(value.inProgress),
      conflicts: stringList(value.conflicts),
      ...(typeof value.diff === 'string' ? { diff: value.diff } : {}),
      ...(typeof value.diffStat === 'string' ? { diffStat: value.diffStat } : {}),
      ...(typeof value.log === 'string' ? { log: value.log } : {}),
    },
  };
}

export interface WireDiffFile {
  path: string;
  added: number;
  deleted: number;
  status: 'modified' | 'untracked' | 'deleted';
}

/**
 * invariant: the working tree against HEAD, untracked files included, each
 * against nothing. `context` is the lines around each hunk; `paths` narrows to
 * some files.
 */
export async function sbWorkspaceGitDiff(
  target: SandboxTarget,
  input: { id: string; context?: number; paths?: string[]; statOnly?: boolean }
): Promise<
  ClientResult<{ branch: string; diff: string; files: WireDiffFile[]; truncated: boolean }>
> {
  const result = await workspaceCall('git-diff', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || !Array.isArray(value.files)) return malformed();
  const files: WireDiffFile[] = [];
  for (const raw of value.files) {
    if (!isRecord(raw)) return malformed();
    files.push({
      path: str(raw.path),
      added: typeof raw.added === 'number' ? raw.added : 0,
      deleted: typeof raw.deleted === 'number' ? raw.deleted : 0,
      status:
        raw.status === 'untracked'
          ? 'untracked'
          : raw.status === 'deleted'
            ? 'deleted'
            : 'modified',
    });
  }
  return {
    ok: true,
    val: {
      branch: str(value.branch),
      diff: str(value.diff),
      files,
      truncated: value.truncated === true,
    },
  };
}

export interface WireCommit {
  sha: string;
  shortSha: string;
  subject: string;
  /** invariant: the commit message past its subject line and the blank line after it, if any. */
  body: string;
  author: string;
  /** invariant: ISO 8601, as git wrote it. */
  date: string;
  parents: string[];
}

/**
 * invariant: the commit is named by its hash or a prefix. `pushed` when a remote
 * branch holds it, `inHead` when the current branch's history does. `statOnly`
 * skips the diff text.
 */
export async function sbWorkspaceGitShow(
  target: SandboxTarget,
  input: { id: string; commit: string; context?: number; statOnly?: boolean }
): Promise<
  ClientResult<{
    branch: string;
    commit: WireCommit;
    pushed: boolean;
    inHead: boolean;
    diff: string;
    files: WireDiffFile[];
    truncated: boolean;
  }>
> {
  const result = await workspaceCall('git-show', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || !isRecord(value.commit) || !Array.isArray(value.files)) {
    return malformed();
  }
  const files: WireDiffFile[] = [];
  for (const raw of value.files) {
    if (!isRecord(raw)) return malformed();
    files.push({
      path: str(raw.path),
      added: typeof raw.added === 'number' ? raw.added : 0,
      deleted: typeof raw.deleted === 'number' ? raw.deleted : 0,
      status: 'modified',
    });
  }
  const commit = value.commit;
  return {
    ok: true,
    val: {
      branch: str(value.branch),
      commit: {
        sha: str(commit.sha),
        shortSha: str(commit.shortSha),
        subject: str(commit.subject),
        body: str(commit.body),
        author: str(commit.author),
        date: str(commit.date),
        parents: Array.isArray(commit.parents)
          ? commit.parents.filter((entry): entry is string => typeof entry === 'string')
          : [],
      },
      pushed: value.pushed === true,
      inHead: value.inHead === true,
      diff: str(value.diff),
      files,
      truncated: value.truncated === true,
    },
  };
}

export async function sbWorkspaceGitCommit(
  target: SandboxTarget,
  input: {
    id: string;
    message: string;
    paths?: string[];
    newBranch?: string;
    author: { name: string; email: string };
  }
): Promise<ClientResult<{ branch: string; commit: string }>> {
  const result = await workspaceCall('git-commit', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return { ok: true, val: { branch: str(value.branch), commit: str(value.commit) } };
}

export async function sbWorkspaceGitPush(
  target: SandboxTarget,
  input: {
    id: string;
    gitProxy: GitProxy;
    branch?: string;
    /**
     * security: replaces the remote branch (after a rebase) only while it is
     * still where this checkout last saw it. Never a plain force.
     */
    forceWithLease?: boolean;
  }
): Promise<
  ClientResult<{ branch: string; remoteBranch: string; forced: boolean; output: string }>
> {
  const result = await workspaceCall('git-push', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return {
    ok: true,
    val: {
      branch: str(value.branch),
      remoteBranch: str(value.remoteBranch),
      forced: value.forced === true,
      output: str(value.output),
    },
  };
}

export async function sbWorkspaceGitPull(
  target: SandboxTarget,
  input: { id: string; gitProxy: GitProxy; branch?: string }
): Promise<ClientResult<{ branch: string; output: string }>> {
  const result = await workspaceCall('git-pull', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return { ok: true, val: { branch: str(value.branch), output: str(value.output) } };
}

/**
 * invariant: `git reset --hard` plus `git clean -fd`. Irreversible; the caller
 * has already confirmed.
 */
export async function sbWorkspaceGitDiscard(
  target: SandboxTarget,
  input: { id: string }
): Promise<ClientResult<{ branch: string }>> {
  const result = await workspaceCall('git-discard', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return { ok: true, val: { branch: str(value.branch) } };
}

export interface WireLogEntry {
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  email: string;
  date: string;
  /** invariant: branch and tag names at this commit. */
  refs: string[];
  parents: string[];
}

function logEntryOf(value: unknown): WireLogEntry | null {
  if (!isRecord(value) || !str(value.sha)) return null;
  return {
    sha: str(value.sha),
    shortSha: str(value.shortSha),
    subject: str(value.subject),
    author: str(value.author),
    email: str(value.email),
    date: str(value.date),
    refs: stringList(value.refs),
    parents: stringList(value.parents),
  };
}

/**
 * invariant: `ref` is a revision or a range (`main..HEAD`); `paths` narrows to
 * some files; `grep` and `author` filter; `max`/`skip` page. `all` walks every
 * branch instead of `ref`.
 */
export async function sbWorkspaceGitLog(
  target: SandboxTarget,
  input: {
    id: string;
    ref?: string;
    paths?: string[];
    grep?: string;
    author?: string;
    max?: number;
    skip?: number;
    all?: boolean;
  }
): Promise<ClientResult<{ branch: string; commits: WireLogEntry[]; truncated: boolean }>> {
  const result = await workspaceCall('git-log', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || !Array.isArray(value.commits)) return malformed();
  const commits: WireLogEntry[] = [];
  for (const raw of value.commits) {
    const entry = logEntryOf(raw);
    if (!entry) return malformed();
    commits.push(entry);
  }
  return {
    ok: true,
    val: { branch: str(value.branch), commits, truncated: value.truncated === true },
  };
}

/**
 * invariant: fetches with the person's own access, one branch or all of origin;
 * `prune` drops remote branches that are gone.
 */
export async function sbWorkspaceGitFetch(
  target: SandboxTarget,
  input: { id: string; gitProxy: GitProxy; branch?: string; prune?: boolean }
): Promise<ClientResult<{ branch: string; output: string }>> {
  const result = await workspaceCall('git-fetch', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return { ok: true, val: { branch: str(value.branch), output: str(value.output) } };
}

export interface WireLocalBranch {
  name: string;
  current: boolean;
  upstream: string | null;
  sha: string;
  subject: string;
}

export interface WireRemoteBranch {
  name: string;
  sha: string;
  subject: string;
}

/**
 * invariant: `list` answers the local branches (with their upstreams) and the
 * remote-tracking ones. `create` makes one at `start` (default HEAD). `switch`
 * checks one out: a remote branch by its short name becomes a tracking branch,
 * and `create` makes a new one at `start` first. `delete` removes a local
 * branch, `force` even when unmerged.
 */
export async function sbWorkspaceGitBranch(
  target: SandboxTarget,
  input: {
    id: string;
    action: 'list' | 'create' | 'switch' | 'delete';
    name?: string;
    start?: string;
    create?: boolean;
    force?: boolean;
  }
): Promise<
  ClientResult<{
    branch: string;
    output: string;
    local: WireLocalBranch[];
    remote: WireRemoteBranch[];
  }>
> {
  const result = await workspaceCall('git-branch', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  const local: WireLocalBranch[] = [];
  for (const raw of Array.isArray(value.local) ? value.local : []) {
    if (!isRecord(raw)) return malformed();
    local.push({
      name: str(raw.name),
      current: raw.current === true,
      upstream: optStr(raw.upstream) ?? null,
      sha: str(raw.sha),
      subject: str(raw.subject),
    });
  }
  const remote: WireRemoteBranch[] = [];
  for (const raw of Array.isArray(value.remote) ? value.remote : []) {
    if (!isRecord(raw)) return malformed();
    remote.push({ name: str(raw.name), sha: str(raw.sha), subject: str(raw.subject) });
  }
  return {
    ok: true,
    val: { branch: str(value.branch), output: str(value.output), local, remote },
  };
}

export interface WireGitOperationOutcome {
  branch: string;
  /** invariant: true also when there was nothing to do. */
  completed: boolean;
  inProgress: WireGitOperation | null;
  conflicts: string[];
  output: string;
}

function operationOutcomeOf(value: unknown): WireGitOperationOutcome | null {
  if (!isRecord(value)) return null;
  return {
    branch: str(value.branch),
    completed: value.completed === true,
    inProgress: gitOperationOf(value.inProgress),
    conflicts: stringList(value.conflicts),
    output: str(value.output),
  };
}

/**
 * invariant: `start` rebases the current branch onto a revision (fetch first for
 * a remote one). When it stops on conflicts: `continue` after the files are
 * fixed and staged, `skip` the commit, or `abort` back to where it was.
 * Reapplied commits are committed as `author`.
 */
export async function sbWorkspaceGitRebase(
  target: SandboxTarget,
  input: {
    id: string;
    action: 'start' | 'continue' | 'skip' | 'abort';
    onto?: string;
    autostash?: boolean;
    author?: { name: string; email: string };
  }
): Promise<ClientResult<WireGitOperationOutcome>> {
  const result = await workspaceCall('git-rebase', target, input);
  if (!result.ok) return result;
  const outcome = operationOutcomeOf(result.val);
  return outcome ? { ok: true, val: outcome } : malformed();
}

/** invariant: the same continue/abort shape as a rebase when it stops on conflicts. */
export async function sbWorkspaceGitMerge(
  target: SandboxTarget,
  input: {
    id: string;
    action: 'start' | 'continue' | 'abort';
    ref?: string;
    message?: string;
    noFastForward?: boolean;
    squash?: boolean;
    author?: { name: string; email: string };
  }
): Promise<ClientResult<WireGitOperationOutcome>> {
  const result = await workspaceCall('git-merge', target, input);
  if (!result.ok) return result;
  const outcome = operationOutcomeOf(result.val);
  return outcome ? { ok: true, val: outcome } : malformed();
}

/**
 * invariant: `soft` keeps the index, `mixed` the working tree, `hard` nothing,
 * `keep` the uncommitted work. `target` defaults to HEAD. With `paths`, those
 * files are unstaged instead.
 */
export async function sbWorkspaceGitReset(
  target: SandboxTarget,
  input: {
    id: string;
    mode?: 'soft' | 'mixed' | 'hard' | 'keep';
    target?: string;
    paths?: string[];
  }
): Promise<ClientResult<{ branch: string; head: string; output: string }>> {
  const result = await workspaceCall('git-reset', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return {
    ok: true,
    val: { branch: str(value.branch), head: str(value.head), output: str(value.output) },
  };
}

export interface WireStash {
  index: number;
  ref: string;
  message: string;
  date: string;
}

/**
 * invariant: `push` puts the work away (`includeUntracked` for new files,
 * `paths` for some); pop, apply, drop and show go by position.
 */
export async function sbWorkspaceGitStash(
  target: SandboxTarget,
  input: {
    id: string;
    action: 'list' | 'push' | 'pop' | 'apply' | 'drop' | 'show';
    message?: string;
    includeUntracked?: boolean;
    paths?: string[];
    index?: number;
    author?: { name: string; email: string };
  }
): Promise<
  ClientResult<{ branch: string; stashes: WireStash[]; output: string; conflicts: string[] }>
> {
  const result = await workspaceCall('git-stash', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  const stashes: WireStash[] = [];
  for (const raw of Array.isArray(value.stashes) ? value.stashes : []) {
    if (!isRecord(raw)) return malformed();
    stashes.push({
      index: typeof raw.index === 'number' ? raw.index : 0,
      ref: str(raw.ref),
      message: str(raw.message),
      date: str(raw.date),
    });
  }
  return {
    ok: true,
    val: {
      branch: str(value.branch),
      stashes,
      output: str(value.output),
      conflicts: stringList(value.conflicts),
    },
  };
}

/**
 * invariant: only names what would go by default; `dryRun: false` removes.
 * `ignored` takes ignored files too.
 */
export async function sbWorkspaceGitClean(
  target: SandboxTarget,
  input: { id: string; dryRun?: boolean; ignored?: boolean; paths?: string[] }
): Promise<ClientResult<{ branch: string; dryRun: boolean; paths: string[] }>> {
  const result = await workspaceCall('git-clean', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return {
    ok: true,
    val: {
      branch: str(value.branch),
      dryRun: value.dryRun !== false,
      paths: stringList(value.paths),
    },
  };
}

/** invariant: `set`/`add` are cone mode unless `cone: false`; `disable` is the whole tree. */
export async function sbWorkspaceGitSparseCheckout(
  target: SandboxTarget,
  input: {
    id: string;
    action: 'list' | 'set' | 'add' | 'disable';
    paths?: string[];
    cone?: boolean;
  }
): Promise<ClientResult<{ branch: string; enabled: boolean; patterns: string[]; output: string }>> {
  const result = await workspaceCall('git-sparse-checkout', target, input);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  return {
    ok: true,
    val: {
      branch: str(value.branch),
      enabled: value.enabled === true,
      patterns: stringList(value.patterns),
      output: str(value.output),
    },
  };
}

/** security: the name and when, never the value. */
export interface WireEnvVariable {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

function envVariableOf(value: unknown): WireEnvVariable | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  const name = str(value.name);
  if (!id || !name) return null;
  return {
    id,
    name,
    createdAt: str(value.createdAt),
    updatedAt: str(value.updatedAt),
    lastUsedAt: optStr(value.lastUsedAt) ?? null,
  };
}

export async function sbEnvList(target: SandboxTarget): Promise<ClientResult<WireEnvVariable[]>> {
  const result = await callJson('env/list', { ...target });
  if (!result.ok) return result;
  if (!isRecord(result.val) || !Array.isArray(result.val.variables)) return malformed();
  const variables: WireEnvVariable[] = [];
  for (const raw of result.val.variables) {
    const variable = envVariableOf(raw);
    if (!variable) return malformed();
    variables.push(variable);
  }
  return { ok: true, val: variables };
}

/** security: the value travels to the worker over the internal seam and nowhere else. */
export async function sbEnvSet(
  target: SandboxTarget,
  input: { name: string; value: string }
): Promise<ClientResult<WireEnvVariable>> {
  const result = await callJson('env/set', { ...target, ...input });
  if (!result.ok) return result;
  const variable = isRecord(result.val) ? envVariableOf(result.val.variable) : null;
  return variable ? { ok: true, val: variable } : malformed();
}

/**
 * invariant: replaces the whole set (a pasted .env file). Every name given is
 * set, every name absent is removed, and the worker refuses the lot if any entry
 * is unacceptable. An empty map clears them.
 */
export async function sbEnvReplace(
  target: SandboxTarget,
  values: Record<string, string>
): Promise<ClientResult<WireEnvVariable[]>> {
  const result = await callJson('env/replace', { ...target, values });
  if (!result.ok) return result;
  if (!isRecord(result.val) || !Array.isArray(result.val.variables)) return malformed();
  const variables: WireEnvVariable[] = [];
  for (const raw of result.val.variables) {
    const variable = envVariableOf(raw);
    if (!variable) return malformed();
    variables.push(variable);
  }
  return { ok: true, val: variables };
}

export async function sbEnvDelete(
  target: SandboxTarget,
  name: string
): Promise<ClientResult<{ name: string }>> {
  const result = await callJson('env/delete', { ...target, name });
  if (!result.ok) return result;
  if (!isRecord(result.val) || !result.val.deleted) return malformed();
  return { ok: true, val: { name: str(result.val.name) } };
}

export type WireServiceStatus = 'starting' | 'running' | 'stopped' | 'failed' | 'gone';

export interface WireService {
  id: string;
  name: string;
  image: string;
  status: WireServiceStatus;
  error: string | null;
  host: string | null;
  ports: number[];
  exportNames: string[];
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
}

function serviceStatusOf(value: unknown): WireServiceStatus {
  switch (value) {
    case 'starting':
    case 'running':
    case 'stopped':
    case 'gone':
      return value;
    default:
      return 'failed';
  }
}

function serviceOf(value: unknown): WireService | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  const name = str(value.name);
  const status = str(value.status);
  if (!id || !name || !status) return null;
  return {
    id,
    name,
    image: str(value.image),
    status: serviceStatusOf(status),
    error: optStr(value.error) ?? null,
    host: optStr(value.host) ?? null,
    ports: Array.isArray(value.ports)
      ? value.ports.filter((port): port is number => typeof port === 'number')
      : [],
    exportNames: Array.isArray(value.exportNames)
      ? value.exportNames.filter((entry): entry is string => typeof entry === 'string')
      : [],
    createdAt: str(value.createdAt),
    lastUsedAt: str(value.lastUsedAt),
    expiresAt: str(value.expiresAt),
  };
}

function servicesOf(value: unknown): WireService[] | null {
  if (!isRecord(value) || !Array.isArray(value.services)) return null;
  const services: WireService[] = [];
  for (const raw of value.services) {
    const service = serviceOf(raw);
    if (!service) return null;
    services.push(service);
  }
  return services;
}

/** invariant: each service is checked against the engine as it is listed. */
export async function sbServiceList(target: SandboxTarget): Promise<ClientResult<WireService[]>> {
  const result = await callJson('services/list', { ...target });
  if (!result.ok) return result;
  const services = servicesOf(result.val);
  return services ? { ok: true, val: services } : malformed();
}

/**
 * security: the image is pulled against the organization's rules.
 *
 * why: a pull can take minutes, so this waits well past the ordinary request
 * timeout.
 */
export async function sbServiceStart(
  target: SandboxTarget,
  input: {
    name: string;
    image: string;
    env?: Record<string, string>;
    exports?: Record<string, string>;
  }
): Promise<ClientResult<WireService>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/v1/services/start`, {
      method: 'POST',
      headers: { ...sandboxAuthHeaders(cfg), 'content-type': 'application/json' },
      body: wireBody({ ...target, ...input }),
      signal: AbortSignal.timeout(6 * 60_000),
    });
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    return unreachable('The sandbox service answered an unreadable response.');
  }
  const service = isRecord(value) ? serviceOf(value.service) : null;
  return service ? { ok: true, val: service } : malformed();
}

/** invariant: the container is removed with its data; the name is free again. */
export async function sbServiceStop(
  target: SandboxTarget,
  name: string
): Promise<ClientResult<WireService>> {
  const result = await callJson('services/stop', { ...target, name });
  if (!result.ok) return result;
  const service = isRecord(result.val) ? serviceOf(result.val.service) : null;
  return service ? { ok: true, val: service } : malformed();
}

/**
 * invariant: each line is stamped by the engine, and the stamp is what to pass
 * as `since` next time. `since` is such a stamp or a duration back from now
 * (`5m`); `match` keeps only lines a word or a regular expression matches,
 * case-insensitively.
 */
export async function sbServiceLogs(
  target: SandboxTarget,
  input: { name: string; lines?: number; since?: string; match?: string }
): Promise<
  ClientResult<{
    service: WireService;
    logs: string;
    truncated: boolean;
    count: number;
    lastAt: string | null;
  }>
> {
  const result = await callJson('services/logs', { ...target, ...input });
  if (!result.ok) return result;
  if (!isRecord(result.val) || typeof result.val.logs !== 'string') return malformed();
  const service = serviceOf(result.val.service);
  if (!service) return malformed();
  return {
    ok: true,
    val: {
      service,
      logs: result.val.logs,
      truncated: result.val.truncated === true,
      count: typeof result.val.count === 'number' ? result.val.count : 0,
      lastAt: optStr(result.val.lastAt) ?? null,
    },
  };
}

export interface WireServiceLogEntry {
  service: string;
  /** vendor: RFC 3339 with nanoseconds, as the engine stamps it; the cursor for the next tail. */
  at: string;
  line: string;
}

/**
 * invariant: every service's lines in one time-ordered stream. `since` is the
 * `at` of the last entry already shown, or a duration such as `5m`, and keeps
 * only what came after it; `match` keeps only the lines it matches.
 */
export async function sbServicesTail(
  target: SandboxTarget,
  input: { lines?: number; since?: string; match?: string } = {}
): Promise<
  ClientResult<{ entries: WireServiceLogEntry[]; truncated: boolean; unreadable: string[] }>
> {
  const result = await callJson('services/tail', { ...target, ...input });
  if (!result.ok) return result;
  if (!isRecord(result.val) || !Array.isArray(result.val.entries)) return malformed();
  const entries: WireServiceLogEntry[] = [];
  for (const raw of result.val.entries) {
    if (!isRecord(raw)) return malformed();
    const service = str(raw.service);
    const at = str(raw.at);
    if (!service || !at || typeof raw.line !== 'string') return malformed();
    entries.push({ service, at, line: raw.line });
  }
  return {
    ok: true,
    val: {
      entries,
      truncated: result.val.truncated === true,
      unreadable: Array.isArray(result.val.unreadable)
        ? result.val.unreadable.filter((entry): entry is string => typeof entry === 'string')
        : [],
    },
  };
}

export type WirePreviewStatus = 'starting' | 'running' | 'exited';

export interface WirePreviewPort {
  name: string;
  port: number;
  /** invariant: the port's share token when the preview is public; null otherwise. */
  token: string | null;
  /** invariant: where the web app serves this port; the public address when it has a token. */
  url: string;
  /**
   * invariant: that address's path when the preview keeps it as the app's base
   * path; null otherwise.
   */
  basePath: string | null;
}

export interface WirePreview {
  id: string;
  name: string;
  workspaceId: string;
  command: string;
  /** invariant: the first port is primary (`PORT`, the `…/app/` address). */
  ports: WirePreviewPort[];
  /** why: the first port's number, token and address, for a reader that wants one of each. */
  port: number;
  token: string | null;
  url: string;
  status: WirePreviewStatus;
  exitCode: number | null;
  signal: string | null;
  startedAt: string;
  lastUsedAt: string;
  expiresAt: string;
}

function previewPortOf(value: unknown): WirePreviewPort | null {
  if (!isRecord(value) || !str(value.name) || typeof value.port !== 'number') return null;
  return {
    name: str(value.name),
    port: value.port,
    token: optStr(value.token) ?? null,
    url: str(value.url),
    basePath: optStr(value.basePath) ?? null,
  };
}

function previewOf(value: unknown): WirePreview | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  const name = str(value.name);
  const status = str(value.status);
  if (!id || !name || (status !== 'starting' && status !== 'running' && status !== 'exited')) {
    return null;
  }
  const ports: WirePreviewPort[] = [];
  for (const raw of Array.isArray(value.ports) ? value.ports : []) {
    const port = previewPortOf(raw);
    if (!port) return null;
    ports.push(port);
  }
  const [primary] = ports;
  return {
    id,
    name,
    workspaceId: str(value.workspaceId),
    command: str(value.command),
    ports,
    port: primary?.port ?? 0,
    token: primary?.token ?? null,
    url: primary?.url ?? '',
    status,
    exitCode: typeof value.exitCode === 'number' ? value.exitCode : null,
    signal: optStr(value.signal) ?? null,
    startedAt: str(value.startedAt),
    lastUsedAt: str(value.lastUsedAt),
    expiresAt: str(value.expiresAt),
  };
}

export async function sbPreviewList(target: SandboxTarget): Promise<ClientResult<WirePreview[]>> {
  const result = await callJson('previews/list', { ...target });
  if (!result.ok) return result;
  if (!isRecord(result.val) || !Array.isArray(result.val.previews)) return malformed();
  const previews: WirePreview[] = [];
  for (const raw of result.val.previews) {
    const preview = previewOf(raw);
    if (!preview) return malformed();
    previews.push(preview);
  }
  return { ok: true, val: previews };
}

export interface PreviewPortRequest {
  name: string;
  url: string;
  token?: string;
}

/**
 * invariant: waits up to `waitMs` (the worker's ceiling applies) for the first
 * port to accept connections. `ports` names the ports the server needs, the
 * first one primary, each with where the web app will serve it, told to the
 * process as RENKEI_PREVIEW_URL(_<NAME>); the numbers come from the worker's
 * pool. Answers which ports listen yet, and the first lines either way.
 */
export async function sbPreviewStart(
  target: SandboxTarget,
  input: {
    id: string;
    name: string;
    command: string;
    ports: PreviewPortRequest[];
    /**
     * invariant: asks the server for each address's whole path; the app's base
     * path is that path.
     */
    basePath?: boolean;
    waitMs?: number;
  }
): Promise<ClientResult<{ preview: WirePreview; listening: string[]; logs: string }>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/v1/previews/start`, {
      method: 'POST',
      headers: { ...sandboxAuthHeaders(cfg), 'content-type': 'application/json' },
      body: wireBody({ ...target, ...input }),
      signal: AbortSignal.timeout(Math.min(10 * 60_000, (input.waitMs ?? 60_000) + 30_000)),
    });
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    return unreachable('The sandbox service answered an unreadable response.');
  }
  const preview = isRecord(value) ? previewOf(value.preview) : null;
  if (!preview || !isRecord(value)) return malformed();
  return {
    ok: true,
    val: { preview, listening: stringList(value.listening), logs: str(value.logs) },
  };
}

export async function sbPreviewLogs(
  target: SandboxTarget,
  input: { name: string; lines?: number }
): Promise<
  ClientResult<{ preview: WirePreview; logs: string; truncated: boolean; count: number }>
> {
  const result = await callJson('previews/logs', { ...target, ...input });
  if (!result.ok) return result;
  if (!isRecord(result.val) || typeof result.val.logs !== 'string') return malformed();
  const preview = previewOf(result.val.preview);
  if (!preview) return malformed();
  return {
    ok: true,
    val: {
      preview,
      logs: result.val.logs,
      truncated: result.val.truncated === true,
      count: typeof result.val.count === 'number' ? result.val.count : 0,
    },
  };
}

export async function sbPreviewStop(
  target: SandboxTarget,
  name: string
): Promise<ClientResult<WirePreview>> {
  const result = await callJson('previews/stop', { ...target, name });
  if (!result.ok) return result;
  const preview = isRecord(result.val) ? previewOf(result.val.preview) : null;
  return preview ? { ok: true, val: preview } : malformed();
}

/** why: a preview lives minutes, not days. */
const TOKEN_HOLDER_TTL_MS = 60_000;
const tokenHolders = new Map<string, { holder: SandboxEndpoint; until: number }>();

export function resetPreviewTokenHoldersForTests(): void {
  tokenHolders.clear();
}

/**
 * why: a share link names no caller, so there is no assignment to read. Each
 * live instance is asked whether the token is one of its own, and the answer is
 * remembered for a minute.
 *
 * invariant: with one address to ask (no instance registered) that is the
 * answer; a token nobody holds goes to the first, which says so.
 */
async function tokenEndpoint(token: string): Promise<SandboxEndpoint | null> {
  const endpoints = await sandboxEndpoints();
  const first = endpoints[0];
  if (!first) return null;
  if (endpoints.length === 1) return first;
  const now = Date.now();
  const known = tokenHolders.get(token);
  // why: the holder is kept as it was found, its own key and headers with it,
  // because behind an orchestrator each sandbox has a key of its own.
  if (known && known.until > now) return known.holder;
  const answers = await Promise.all(
    endpoints.map(async (endpoint) => {
      try {
        const response = await fetch(`${endpoint.url}/v1/previews/holds-token`, {
          method: 'POST',
          headers: { ...sandboxAuthHeaders(endpoint), 'content-type': 'application/json' },
          body: JSON.stringify({ token }),
          signal: AbortSignal.timeout(5_000),
        });
        const value: unknown = response.ok ? await response.json() : null;
        return isRecord(value) && value.held === true;
      } catch {
        return false;
      }
    })
  );
  const holder = endpoints[answers.indexOf(true)];
  if (!holder) return first;
  tokenHolders.set(token, { holder, until: now + TOKEN_HOLDER_TTL_MS });
  return holder;
}

/**
 * invariant: a member's request goes to the worker's proxy path with the subject
 * in a header, for the first port or a named one; a share token's goes with the
 * headers the worker needs. `path` is what follows the preview's own prefix,
 * query included. `bare` says the browser's address ended at the prefix with no
 * slash after it, which the worker passes on to a preview that keeps its base
 * path.
 */
export async function sbPreviewProxyTarget(
  ref: { subject: string; name: string; port?: string | null } | { token: string },
  path: string,
  options: { bare?: boolean } = {}
): Promise<{ url: string; headers: Record<string, string> } | null> {
  const rest = `${options.bare ? '' : '/'}${path.replace(/^\/+/, '')}`;
  if ('token' in ref) {
    const holder = await tokenEndpoint(ref.token);
    if (!holder) return null;
    return {
      url: `${holder.url}/v1/previews/public/${encodeURIComponent(ref.token)}${rest}`,
      headers: { ...sandboxAuthHeaders(holder) },
    };
  }
  const cfg = await sandboxEndpointFor(ref.subject, undefined, ref.subject);
  if (!cfg) return null;
  const where = ref.port
    ? `port/${encodeURIComponent(ref.name)}/${encodeURIComponent(ref.port)}`
    : `proxy/${encodeURIComponent(ref.name)}`;
  return {
    url: `${cfg.url}/v1/previews/${where}${rest}`,
    headers: { ...sandboxAuthHeaders(cfg), 'x-sandbox-subject': ref.subject },
  };
}

export interface WireImageRule {
  id: string;
  pattern: string;
  note: string | null;
  registryUsername: string | null;
  createdAt: string;
  updatedAt: string;
}

function imageRuleOf(value: unknown): WireImageRule | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  const pattern = str(value.pattern);
  if (!id || !pattern) return null;
  return {
    id,
    pattern,
    note: optStr(value.note) ?? null,
    registryUsername: optStr(value.registryUsername) ?? null,
    createdAt: str(value.createdAt),
    updatedAt: str(value.updatedAt),
  };
}

function imageRulesOf(value: unknown): WireImageRule[] | null {
  if (!isRecord(value) || !Array.isArray(value.rules)) return null;
  const rules: WireImageRule[] = [];
  for (const raw of value.rules) {
    const rule = imageRuleOf(raw);
    if (!rule) return null;
    rules.push(rule);
  }
  return rules;
}

export async function sbImageRulesList(): Promise<ClientResult<WireImageRule[]>> {
  const result = await callJson('services/rules/list', {});
  if (!result.ok) return result;
  const rules = imageRulesOf(result.val);
  return rules ? { ok: true, val: rules } : malformed();
}

/**
 * invariant: no id adds a rule, an id changes one. On a change, an absent
 * credential leaves the stored one alone and `clearCredential` removes it.
 * `dropped` says what the worker took off the pattern (a tag, a digest) to make
 * a rule of it.
 *
 * security: a registry credential travels to the worker over the internal seam
 * and nowhere else.
 */
export async function sbImageRuleSet(input: {
  id?: string;
  pattern: string;
  note?: string | null;
  registryUsername?: string;
  registrySecret?: string;
  clearCredential?: boolean;
}): Promise<ClientResult<{ rule: WireImageRule; dropped: string | null }>> {
  const result = await callJson('services/rules/set', { ...input });
  if (!result.ok) return result;
  const rule = isRecord(result.val) ? imageRuleOf(result.val.rule) : null;
  if (!rule) return malformed();
  return {
    ok: true,
    val: { rule, dropped: isRecord(result.val) ? (optStr(result.val.dropped) ?? null) : null },
  };
}

export async function sbImageRuleDelete(id: string): Promise<ClientResult<{ id: string }>> {
  const result = await callJson('services/rules/delete', { id });
  if (!result.ok) return result;
  if (!isRecord(result.val) || !result.val.deleted) return malformed();
  return { ok: true, val: { id: str(result.val.id) } };
}

/** invariant: puts the seeded public images back and leaves what the organization added or kept. */
export async function sbImageRulesRestore(): Promise<
  ClientResult<{ added: number; rules: WireImageRule[] }>
> {
  const result = await callJson('services/rules/restore', {});
  if (!result.ok) return result;
  const rules = imageRulesOf(result.val);
  if (!rules || !isRecord(result.val)) return malformed();
  return {
    ok: true,
    val: { added: typeof result.val.added === 'number' ? result.val.added : 0, rules },
  };
}

export interface WireScriptInput {
  id: string;
  filename: string;
  /**
   * invariant: the path the script saw the file at, relative to its working
   * directory (`in/<name>`).
   */
  path: string;
  sizeBytes: number;
}

export interface WireScriptResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /**
   * invariant: the worker was stopped (a restart, a deploy) while the script ran
   * and killed it: not finished, run it again.
   */
  interrupted: boolean;
  truncated: boolean;
  durationMs: number;
  timeoutMs: number;
  inputs: WireScriptInput[];
  /** invariant: what the script left in `out/`, now staged. */
  outputs: WireSandboxFile[];
  /** invariant: what it left there that could not be staged, and why. */
  skippedOutputs: { filename: string; reason: string }[];
  /**
   * security: false on a worker that cannot make a network namespace: the script
   * had the container's network.
   */
  networkIsolated: boolean;
  /** security: false on an unprivileged worker: the script ran as the worker's own user. */
  uidIsolated: boolean;
}

/**
 * invariant: a long run needs its own timeout, up to the worker's ceiling. Never
 * retried: the script may have started before a connection dropped.
 */
export async function sbRunScript(
  target: SandboxTarget,
  input: { code: string; files?: string[]; timeoutMs?: number },
  options: {
    /**
     * why: ends the call early when a chat turn stopped while the script ran.
     * Dropping the connection is what tells the worker to kill it
     * (script-endpoints.ts watches for it), so the process does not run on after
     * the person said stop.
     */
    signal?: AbortSignal;
  } = {}
): Promise<ClientResult<WireScriptResult>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  // why: the client waits a little beyond the script's own limit, because the
  // worker kills the process at timeoutMs, stages what it wrote, and answers.
  const wait = Math.min(15 * 60_000, (input.timeoutMs ?? 60_000) + 60_000);
  const timeout = AbortSignal.timeout(wait);
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/v1/scripts/run`, {
      method: 'POST',
      headers: { ...sandboxAuthHeaders(cfg), 'content-type': 'application/json' },
      body: wireBody({ ...target, ...input }),
      signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
    });
  } catch (error) {
    if (options.signal?.aborted) return unreachable('The script was stopped.');
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    return unreachable('The sandbox service answered an unreadable response.');
  }
  if (!isRecord(value) || typeof value.stdout !== 'string' || typeof value.stderr !== 'string') {
    return malformed();
  }
  const num = (raw: unknown) => (typeof raw === 'number' ? raw : 0);
  const outputs: WireSandboxFile[] = [];
  if (Array.isArray(value.outputs)) {
    for (const entry of value.outputs) {
      const file = fileOf(entry);
      if (!file) return malformed();
      outputs.push(file);
    }
  }
  const inputs: WireScriptInput[] = Array.isArray(value.inputs)
    ? value.inputs.flatMap((entry): WireScriptInput[] =>
        isRecord(entry) &&
        typeof entry.id === 'string' &&
        typeof entry.filename === 'string' &&
        typeof entry.path === 'string'
          ? [
              {
                id: entry.id,
                filename: entry.filename,
                path: entry.path,
                sizeBytes: num(entry.sizeBytes),
              },
            ]
          : []
      )
    : [];
  const skippedOutputs = Array.isArray(value.skippedOutputs)
    ? value.skippedOutputs.flatMap((entry): { filename: string; reason: string }[] =>
        isRecord(entry) && typeof entry.filename === 'string' && typeof entry.reason === 'string'
          ? [{ filename: entry.filename, reason: entry.reason }]
          : []
      )
    : [];
  return {
    ok: true,
    val: {
      exitCode: typeof value.exitCode === 'number' ? value.exitCode : null,
      signal: optStr(value.signal) ?? null,
      stdout: value.stdout,
      stderr: value.stderr,
      timedOut: value.timedOut === true,
      interrupted: value.interrupted === true,
      truncated: value.truncated === true,
      durationMs: num(value.durationMs),
      timeoutMs: num(value.timeoutMs),
      inputs,
      outputs,
      skippedOutputs,
      networkIsolated: value.networkIsolated === true,
      uidIsolated: value.uidIsolated === true,
    },
  };
}

export function clientFailure(error: SandboxClientError): { status: number; message: string } {
  if (error.kind === 'unconfigured') {
    return {
      status: 503,
      message: 'The sandbox scratch space is not configured on this deployment.',
    };
  }
  if (error.kind === 'unreachable') {
    return {
      status: 502,
      message: 'Could not reach the sandbox service; it may be restarting. Try again in a moment.',
    };
  }
  switch (error.type) {
    // invariant: the orchestrator's answer for a sandbox it could not bring up
    // (routing.ts).
    case 'sandbox_starting':
      return {
        status: 503,
        message: error.message ?? 'The sandbox is still starting. Try again in a moment.',
      };
    case 'sandbox_unavailable':
      return {
        status: 502,
        message: error.message ?? 'The sandbox could not be started. Try again in a moment.',
      };
    case 'shutting_down':
      return {
        status: 503,
        message: error.message ?? 'The sandbox service is restarting. Try again in a moment.',
      };
    case 'not_found':
      return {
        status: 404,
        message: error.message ?? 'No such staged file (it may have expired).',
      };
    case 'workspaces_unavailable':
      return {
        status: 503,
        message: error.message ?? 'Code workspaces are not enabled on this deployment.',
      };
    case 'env_unavailable':
      return {
        status: 503,
        message: error.message ?? 'Environment secrets are not enabled on this deployment.',
      };
    case 'services_unavailable':
      return {
        status: 503,
        message: error.message ?? 'Code space services are not enabled on this deployment.',
      };
    case 'scripts_unavailable':
      return {
        status: 503,
        message: error.message ?? 'Scripts are not enabled on this deployment.',
      };
    case 'busy':
      return {
        status: 429,
        message: error.message ?? 'A script is already running; wait for it to finish.',
      };
    case 'secrets_unavailable':
      return {
        status: 503,
        message: error.message ?? 'The worker has no key to seal a registry credential.',
      };
    case 'not_allowed':
      return { status: 403, message: error.message ?? 'That image is not allowed.' };
    case 'exists':
      return { status: 409, message: error.message ?? 'That name is taken.' };
    case 'engine':
      return { status: 502, message: error.message ?? 'The container engine refused.' };
    case 'not_ready':
      return { status: 409, message: error.message ?? 'That workspace is not ready yet.' };
    case 'bad_path':
      return {
        status: 400,
        message: error.message ?? 'That path is not usable inside the workspace.',
      };
    case 'binary_file':
      return { status: 415, message: error.message ?? 'That file is binary.' };
    case 'edit_conflict':
      return { status: 409, message: error.message ?? 'The edit did not apply.' };
    case 'git_failed':
      return { status: 409, message: error.message ?? 'git refused.' };
    case 'git_in_progress':
      return {
        status: 409,
        message: error.message ?? 'A rebase or merge is in progress; finish or abort it first.',
      };
    case 'port_in_use':
      return { status: 409, message: error.message ?? 'That port is already in use.' };
    case 'start_failed':
      return { status: 502, message: error.message ?? 'The preview could not be started.' };
    case 'preview_unreachable':
      return { status: 502, message: error.message ?? 'The preview did not answer.' };
    case 'workspace_limit':
      return { status: 429, message: error.message ?? 'Too many workspaces — delete one first.' };
    case 'env_limit':
      return { status: 429, message: error.message ?? 'Too many variables — remove one first.' };
    case 'blocked_url':
      return { status: 400, message: error.message ?? 'That URL is not allowed.' };
    case 'too_large':
      return { status: 413, message: error.message ?? 'That file is too large to stage.' };
    case 'quota_exceeded':
      return {
        status: 429,
        message: error.message ?? 'The scratch space quota is full — delete a staged file first.',
      };
    case 'fetch_failed':
      return { status: 502, message: error.message ?? 'Could not fetch that URL.' };
    case 'bad_filename':
      return { status: 400, message: 'That filename is not usable — no path separators.' };
    case 'browser_unavailable':
      return {
        status: 503,
        message: error.message ?? 'The sandbox browser is not enabled on this deployment.',
      };
    case 'no_session':
      return {
        status: 409,
        message: error.message ?? 'No page is open — open one with sandbox_browser_navigate first.',
      };
    case 'bad_ref':
      return {
        status: 400,
        message: error.message ?? 'That ref is not on the current page — take a new snapshot.',
      };
    case 'navigation_failed':
      return { status: 502, message: error.message ?? 'The browser could not load that page.' };
    case 'action_failed':
      return {
        status: 400,
        message: error.message ?? 'The browser could not perform that action.',
      };
    case 'secret_unavailable':
      return { status: 403, message: error.message ?? 'That secret cannot be used here.' };
    case 'bad_passphrase':
      return {
        status: 403,
        message: error.message ?? 'That passphrase does not open this secret.',
      };
    case 'secret_exists':
      return { status: 409, message: error.message ?? 'A secret with that name already exists.' };
    case 'secret_limit':
      return { status: 429, message: error.message ?? 'Too many secrets — revoke one first.' };
    default:
      return { status: error.status, message: error.message ?? error.type };
  }
}

export interface WireKernel {
  /**
   * invariant: `kernel` is a real Jupyter kernel in the checkout's environment;
   * `builtin` is the worker's built-in runner.
   */
  engine: 'kernel' | 'builtin';
  /** example: "3.11.2" */
  python: string;
  /**
   * invariant: the sandbox instance holding it, as that instance names itself;
   * '' from a worker that does not say.
   */
  instance: string;
}

export interface WireKernelRun {
  kernel: WireKernel;
  /** invariant: this run started the kernel, so nothing earlier cells defined is there. */
  started: boolean;
  /**
   * invariant: when this run started the kernel, what the answering worker knows
   * became of the notebook's last one: 'idle' (reaped unused), 'ended' (exited,
   * crashed or closed), or null when that worker never had one.
   */
  previous: 'idle' | 'ended' | null;
  /** why: how long the answering worker has been up tells a restart from another replica. */
  workerUptimeMs: number;
  /** vendor: nbformat's own shapes, as a notebook stores them. */
  outputs: unknown[];
  executionCount: number | null;
  /** invariant: the cell ran without raising. */
  succeeded: boolean;
  /** invariant: the cell was interrupted by its time limit. */
  timedOut: boolean;
}

function kernelOf(value: unknown): WireKernel | null {
  if (!isRecord(value)) return null;
  return {
    engine: value.engine === 'kernel' ? 'kernel' : 'builtin',
    python: str(value.python),
    instance: str(value.instance),
  };
}

/**
 * invariant: a kernel is started when the notebook at `path` has none. A caller
 * that goes away does not stop the cell; that is `sbKernelInterrupt`.
 *
 * why: the call lasts as long as the cell. The worker interrupts a cell at
 * `timeoutMs` and still answers, so the client waits a little past that.
 */
export async function sbKernelExecute(
  target: SandboxTarget,
  input: { id: string; path: string; code: string; timeoutMs?: number }
): Promise<ClientResult<WireKernelRun>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  // why: the cell's own limit, the interrupt's grace, and a first start's time
  // on top.
  const wait = (input.timeoutMs ?? 10 * 60_000) + 150_000;
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/v1/workspaces/kernel/execute`, {
      method: 'POST',
      headers: { ...sandboxAuthHeaders(cfg), 'content-type': 'application/json' },
      body: wireBody({ ...target, ...input }),
      signal: AbortSignal.timeout(wait),
    });
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    return unreachable('The sandbox service answered an unreadable response.');
  }
  // vendor: the worker begins its answer before the cell ends (to keep the call
  // alive), so a refusal arrives as a body, not a status.
  if (isRecord(value) && isRecord(value.error)) {
    return {
      ok: false,
      err: {
        kind: 'op',
        type: str(value.error.type) || 'internal',
        message: optStr(value.error.message),
        status: typeof value.error.status === 'number' ? value.error.status : 500,
      },
    };
  }
  const kernel = isRecord(value) ? kernelOf(value.kernel) : null;
  if (!isRecord(value) || !kernel || !Array.isArray(value.outputs)) return malformed();
  return {
    ok: true,
    val: {
      kernel,
      started: value.started === true,
      previous: value.previous === 'idle' || value.previous === 'ended' ? value.previous : null,
      workerUptimeMs: typeof value.workerUptimeMs === 'number' ? value.workerUptimeMs : 0,
      outputs: value.outputs,
      executionCount: typeof value.executionCount === 'number' ? value.executionCount : null,
      succeeded: value.succeeded === true,
      timedOut: value.timedOut === true,
    },
  };
}

export async function sbKernelStatus(
  target: SandboxTarget,
  input: { id: string; path: string }
): Promise<ClientResult<WireKernel | null>> {
  const called = await callJson(
    'workspaces/kernel/status',
    { ...target, ...input },
    { retry: true }
  );
  if (!called.ok) return called;
  return { ok: true, val: isRecord(called.val) ? kernelOf(called.val.kernel) : null };
}

/** invariant: the kernel and its state stay. False when there is no kernel. */
export async function sbKernelInterrupt(
  target: SandboxTarget,
  input: { id: string; path: string }
): Promise<ClientResult<boolean>> {
  const called = await callJson('workspaces/kernel/interrupt', { ...target, ...input });
  if (!called.ok) return called;
  return { ok: true, val: isRecord(called.val) && called.val.interrupted === true };
}

/** invariant: ends everything the kernel holds. False when there was none. */
export async function sbKernelClose(
  target: SandboxTarget,
  input: { id: string; path: string }
): Promise<ClientResult<boolean>> {
  const called = await callJson('workspaces/kernel/close', { ...target, ...input });
  if (!called.ok) return called;
  return { ok: true, val: isRecord(called.val) && called.val.closed === true };
}

/** invariant: one session is for one editor in one checkout. */
export interface WireLspSession {
  id: string;
  server: string;
  workspaceId: string;
  /** invariant: the checkout as the server names it; every document URI is under it. */
  rootUri: string;
  /** vendor: the server's `initialize` capabilities, verbatim, for the editor to register from. */
  capabilities: unknown;
  serverInfo: unknown;
  /** invariant: the editor already had this server and got it back rather than a new one. */
  reused: boolean;
}

/** invariant: the answer is the registry's ids. */
export async function sbLspLanguages(target: SandboxTarget): Promise<ClientResult<string[]>> {
  const called = await callJson('workspaces/lsp/languages', target);
  if (!called.ok) return called;
  const value = called.val;
  if (!isRecord(value) || !Array.isArray(value.languages)) return malformed();
  return {
    ok: true,
    val: value.languages.filter((entry): entry is string => typeof entry === 'string'),
  };
}

export async function sbLspOpen(
  target: SandboxTarget,
  input: { id: string; server: string; clientId: string }
): Promise<ClientResult<WireLspSession>> {
  const called = await callJson('workspaces/lsp/open', { ...target, ...input });
  if (!called.ok) return called;
  const value = called.val;
  if (!isRecord(value) || !str(value.id) || !str(value.rootUri)) return malformed();
  return {
    ok: true,
    val: {
      id: str(value.id),
      server: str(value.server),
      workspaceId: str(value.workspaceId),
      rootUri: str(value.rootUri),
      capabilities: value.capabilities ?? {},
      serverInfo: value.serverInfo ?? null,
      reused: value.reused === true,
    },
  };
}

/** vendor: the worker checks the message and answers 202. */
export async function sbLspSend(
  target: SandboxTarget,
  input: { session: string; message: unknown }
): Promise<ClientResult<void>> {
  const called = await callOp('workspaces/lsp/send', { ...target, ...input });
  if (!called.ok) return called;
  return { ok: true, val: undefined };
}

export async function sbLspClose(
  target: SandboxTarget,
  input: { session: string }
): Promise<ClientResult<boolean>> {
  const called = await callJson('workspaces/lsp/close', { ...target, ...input });
  if (!called.ok) return called;
  return { ok: true, val: isRecord(called.val) && called.val.closed === true };
}

/**
 * invariant: the worker's text/event-stream, handed over as the bytes arrive for
 * the route to relay. No timeout, because the stream lives as long as the editor
 * is open, but `signal` ends it the moment the browser goes.
 */
export async function sbLspEvents(
  target: SandboxTarget,
  input: { session: string },
  signal: AbortSignal
): Promise<ClientResult<ReadableStream<Uint8Array>>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/v1/workspaces/lsp/events`, {
      method: 'POST',
      headers: { ...sandboxAuthHeaders(cfg), 'content-type': 'application/json' },
      body: wireBody({ ...target, ...input }),
      signal,
    });
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  if (!response.body) return unreachable('The sandbox service answered without a stream.');
  return { ok: true, val: response.body };
}

/** invariant: the bounds are @renkei/connector-sandbox's parseChartRequest. */
export interface WireChartRequest {
  source: string;
  format?: 'png' | 'svg' | 'pdf';
  theme?: string;
  background?: string;
  scale?: number;
}

export interface WireChartRendered {
  bytes: Uint8Array;
  mediaType: string;
  width: number;
  height: number;
  diagramType: string;
}

function chartMeasure(headers: Headers): { width: number; height: number; diagramType: string } {
  const width = Number(headers.get('x-chart-width') ?? '0');
  const height = Number(headers.get('x-chart-height') ?? '0');
  let diagramType = 'unknown';
  try {
    diagramType = decodeURIComponent(headers.get('x-chart-diagram') ?? '') || 'unknown';
  } catch {
    // why: a header nobody encoded keeps the default.
  }
  return {
    width: Number.isFinite(width) ? width : 0,
    height: Number.isFinite(height) ? height : 0,
    diagramType,
  };
}

/** why: answers the bytes for a caller that keeps them itself (the chat). */
export async function sbChartRender(
  target: SandboxTarget,
  input: WireChartRequest
): Promise<ClientResult<WireChartRendered>> {
  const called = await callOp('charts/render', { ...target, ...input });
  if (!called.ok) return called;
  try {
    const mediaType = called.val.headers.get('content-type') ?? 'application/octet-stream';
    const bytes = new Uint8Array(await called.val.arrayBuffer());
    return { ok: true, val: { bytes, mediaType, ...chartMeasure(called.val.headers) } };
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
}

export async function sbChartStage(
  target: SandboxTarget,
  input: WireChartRequest & { filename?: string }
): Promise<
  ClientResult<{ file: WireSandboxFile; width: number; height: number; diagramType: string }>
> {
  const result = await callJson('charts/stage', { ...target, ...input });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  const file = fileOf(value.file);
  if (!file) return malformed();
  return {
    ok: true,
    val: {
      file,
      width: typeof value.width === 'number' ? value.width : 0,
      height: typeof value.height === 'number' ? value.height : 0,
      diagramType: str(value.diagramType) || 'unknown',
    },
  };
}

// invariant: one staged sandbox_browser_crawl starts a crawl the worker runs in
// the background (apps/worker-sandbox/src/crawler.ts); these read it back.

export interface WireCrawlRecipe {
  origin: string;
  pattern: string;
  urls?: string[];
  template?: { url: string; values: string[] };
  follow?: { from: string[]; depth: number };
  region: string;
  maxPages: number;
}

export interface WireCrawl {
  id: string;
  status: string;
  recipeName: string | null;
  recipe: WireCrawlRecipe;
  pagesDone: number;
  pagesFailed: number;
  pagesQueued: number;
  nextUrls: string[];
  error: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface WireCrawlTable {
  headers: string[];
  rows: string[][];
}

export interface WireCrawlPage {
  url: string;
  seq: number;
  depth: number;
  status: 'ok' | 'failed';
  title: string | null;
  textChars: number;
  tableCount: number;
  error: string | null;
  /** invariant: only from sbCrawlPages; null when the page failed or did not open. */
  content?: {
    title: string;
    region: string;
    text: string;
    textTruncated: boolean;
    tables: WireCrawlTable[];
  } | null;
}

export interface WireSavedCrawlRecipe {
  name: string;
  recipe: WireCrawlRecipe;
  lastCrawlId: string | null;
  updatedAt: string;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function numOr0(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function crawlRecipeOf(value: unknown): WireCrawlRecipe | null {
  if (!isRecord(value) || typeof value.origin !== 'string' || typeof value.pattern !== 'string') {
    return null;
  }
  const template = isRecord(value.template)
    ? { url: str(value.template.url), values: strings(value.template.values) }
    : undefined;
  const follow = isRecord(value.follow)
    ? { from: strings(value.follow.from), depth: numOr0(value.follow.depth) }
    : undefined;
  return {
    origin: value.origin,
    pattern: value.pattern,
    ...(Array.isArray(value.urls) ? { urls: strings(value.urls) } : {}),
    ...(template ? { template } : {}),
    ...(follow ? { follow } : {}),
    region: str(value.region) || 'auto',
    maxPages: numOr0(value.maxPages),
  };
}

function crawlOf(value: unknown): WireCrawl | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.status !== 'string') {
    return null;
  }
  const recipe = crawlRecipeOf(value.recipe);
  if (!recipe) return null;
  return {
    id: value.id,
    status: value.status,
    recipeName: typeof value.recipeName === 'string' ? value.recipeName : null,
    recipe,
    pagesDone: numOr0(value.pagesDone),
    pagesFailed: numOr0(value.pagesFailed),
    pagesQueued: numOr0(value.pagesQueued),
    nextUrls: strings(value.nextUrls),
    error: typeof value.error === 'string' ? value.error : null,
    createdAt: str(value.createdAt),
    updatedAt: str(value.updatedAt),
    finishedAt: typeof value.finishedAt === 'string' ? value.finishedAt : null,
  };
}

function crawlTableOf(value: unknown): WireCrawlTable | null {
  if (!isRecord(value) || !Array.isArray(value.rows)) return null;
  return { headers: strings(value.headers), rows: value.rows.map(strings) };
}

function crawlPageOf(value: unknown): WireCrawlPage | null {
  if (!isRecord(value) || typeof value.url !== 'string') return null;
  let content: WireCrawlPage['content'];
  if ('content' in value) {
    const raw = value.content;
    content =
      isRecord(raw) && typeof raw.text === 'string'
        ? {
            title: str(raw.title),
            region: str(raw.region),
            text: raw.text,
            textTruncated: raw.textTruncated === true,
            tables: Array.isArray(raw.tables)
              ? raw.tables.flatMap((table) => crawlTableOf(table) ?? [])
              : [],
          }
        : null;
  }
  return {
    url: value.url,
    seq: numOr0(value.seq),
    depth: numOr0(value.depth),
    status: value.status === 'ok' ? 'ok' : 'failed',
    title: typeof value.title === 'string' ? value.title : null,
    textChars: numOr0(value.textChars),
    tableCount: numOr0(value.tableCount),
    error: typeof value.error === 'string' ? value.error : null,
    ...(content !== undefined ? { content } : {}),
  };
}

function crawlPagesOf(value: unknown): WireCrawlPage[] | null {
  if (!Array.isArray(value)) return null;
  const pages: WireCrawlPage[] = [];
  for (const entry of value) {
    const page = crawlPageOf(entry);
    if (!page) return null;
    pages.push(page);
  }
  return pages;
}

/** invariant: a crawl by id, or a saved recipe (its last crawl) by name. */
export interface CrawlRef {
  crawlId?: string;
  recipe?: string;
}

/** invariant: `saveAs` keeps the recipe by name. */
export async function sbCrawlStart(
  target: SandboxTarget,
  input: { plan?: unknown; recipe?: string; saveAs?: string; maxPages?: number }
): Promise<ClientResult<{ crawl: WireCrawl; seeds: number }>> {
  const called = await callJson('crawls/start', { ...target, ...input });
  if (!called.ok) return called;
  const value = called.val;
  const crawl = isRecord(value) ? crawlOf(value.crawl) : null;
  if (!isRecord(value) || !crawl) return malformed();
  return { ok: true, val: { crawl, seeds: numOr0(value.seeds) } };
}

export async function sbCrawlResume(
  target: SandboxTarget,
  input: CrawlRef & { maxPages?: number }
): Promise<ClientResult<WireCrawl>> {
  const called = await callJson('crawls/resume', { ...target, ...input });
  if (!called.ok) return called;
  const crawl = isRecord(called.val) ? crawlOf(called.val.crawl) : null;
  return crawl ? { ok: true, val: crawl } : malformed();
}

export async function sbCrawlStop(
  target: SandboxTarget,
  input: CrawlRef
): Promise<ClientResult<{ stopped: boolean; crawl: WireCrawl }>> {
  const called = await callJson('crawls/stop', { ...target, ...input });
  if (!called.ok) return called;
  const crawl = isRecord(called.val) ? crawlOf(called.val.crawl) : null;
  if (!isRecord(called.val) || !crawl) return malformed();
  return { ok: true, val: { stopped: called.val.stopped === true, crawl } };
}

/** invariant: waits up to `waitMs` for the crawl to finish. */
export async function sbCrawlStatus(
  target: SandboxTarget,
  input: CrawlRef & { waitMs?: number; pageOffset?: number; pageLimit?: number }
): Promise<ClientResult<{ crawl: WireCrawl; pages: WireCrawlPage[] }>> {
  const called = await callJson('crawls/status', { ...target, ...input });
  if (!called.ok) return called;
  const value = called.val;
  const crawl = isRecord(value) ? crawlOf(value.crawl) : null;
  const pages = isRecord(value) ? crawlPagesOf(value.pages) : null;
  return crawl && pages ? { ok: true, val: { crawl, pages } } : malformed();
}

export async function sbCrawlList(
  target: SandboxTarget
): Promise<ClientResult<{ crawls: WireCrawl[]; recipes: WireSavedCrawlRecipe[] }>> {
  const called = await callJson('crawls/status', target);
  if (!called.ok) return called;
  const value = called.val;
  if (!isRecord(value) || !Array.isArray(value.crawls) || !Array.isArray(value.recipes)) {
    return malformed();
  }
  const crawls = value.crawls.flatMap((entry) => crawlOf(entry) ?? []);
  const recipes = value.recipes.flatMap((entry): WireSavedCrawlRecipe[] => {
    if (!isRecord(entry) || typeof entry.name !== 'string') return [];
    const recipe = crawlRecipeOf(entry.recipe);
    return recipe
      ? [
          {
            name: entry.name,
            recipe,
            lastCrawlId: typeof entry.lastCrawlId === 'string' ? entry.lastCrawlId : null,
            updatedAt: str(entry.updatedAt),
          },
        ]
      : [];
  });
  return { ok: true, val: { crawls, recipes } };
}

/** invariant: text and tables as rows, by URL or by position. */
export async function sbCrawlPages(
  target: SandboxTarget,
  input: { crawlId: string; urls?: string[]; offset?: number; limit?: number }
): Promise<ClientResult<{ crawl: WireCrawl; pages: WireCrawlPage[] }>> {
  const called = await callJson('crawls/pages', { ...target, ...input });
  if (!called.ok) return called;
  const value = called.val;
  const crawl = isRecord(value) ? crawlOf(value.crawl) : null;
  const pages = isRecord(value) ? crawlPagesOf(value.pages) : null;
  return crawl && pages ? { ok: true, val: { crawl, pages } } : malformed();
}
