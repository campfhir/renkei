/**
 * The client for the sandbox worker (apps/worker-sandbox) — the ONLY way
 * any other process touches scratch-space bytes. This process holds no
 * scratch disk of its own; the worker resolves every operation against the
 * CALLER's own (tenantId, subject) scope, which is why every function here
 * carries the caller's `subject`.
 *
 * Shared between apps/web (the interactive sandbox_* tools) and apps/worker
 * (the document-ocr-pipeline batch handler staging OCR results) — both need
 * to reach the same isolated worker over the same authenticated HTTP seam.
 *
 * Configuration: SANDBOX_WORKER_URL + SANDBOX_WORKER_API_KEY. Both
 * absent-or-set-together; a missing pair means every operation answers
 * 'unconfigured' — the sandbox is down, never open. Which of the worker's
 * features an organization gets (browser, charts, workspaces, services,
 * scripts) is the organization's own settings AND what the worker reports
 * it can do — `sandboxFeatures(tenantId)` is that check, and the web app
 * registers each feature's tools and pages only where it holds.
 *
 * Errors keep the worker's tag + message so each surface phrases its own
 * refusals; `clientFailure` gives callers one shared status+string mapping
 * so a person and a model hear the same answer.
 */

import { getOrgSettings } from '@renkei/settings';
import { isRecord } from '@renkei/guards';
import {
  awakeSandboxEndpoint,
  forgetSandboxEndpoint,
  sandboxConfig,
  sandboxAuthHeaders,
  sandboxEndpointFor,
  sandboxEndpoints,
  sandboxRouteKey,
  type SandboxEndpoint,
} from './routing';

export {
  TOOL_SCRIPT_MAX_RESUMES,
  openScriptRun,
  readScriptSpec,
  type ScriptRunHandle,
  type ScriptSeal,
} from './tool-script-state';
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
  /** SANDBOX_WORKER_URL / _API_KEY are not set. */
  | { kind: 'unconfigured' }
  /** The worker could not be reached or answered garbage. */
  | { kind: 'unreachable'; message: string }
  /** The worker refused or failed the operation; type is the service tag. */
  | { kind: 'op'; type: string; message: string | undefined; status: number };

export type ClientResult<T> = { ok: true; val: T } | { ok: false; err: SandboxClientError };

export interface SandboxTarget {
  subject: string;
  /**
   * The scratch space within the subject's (migration 169): `chat:<id>`,
   * `space:<id>`, or '' / absent for the person's own. Staged files are
   * listed and read back only in the scope they were staged in.
   */
  scope?: string;
  /**
   * Which instance assignment the call goes by (routing.ts), when it is
   * not the subject's own: an agent's runs act as the agent's owner — the
   * owner's files, grants and uid — but are served by the instance the
   * AGENT is assigned to (`agent:<id>`), as a code space is by its own.
   * Never sent to the worker: it decides where a call goes, not whose it is.
   */
  route?: string;
}

const REQUEST_TIMEOUT_MS = 90_000;

/** The assignment a call for `target` goes by: its route when it names one, else its subject (routing.ts). */
function routeOf(target: { subject: string; route?: string; scope?: string }): Promise<string> {
  return sandboxRouteKey(target);
}

/** Where a call for `target` goes, asked for on behalf of the person it is for. */
async function endpointFor(target: {
  subject: string;
  route?: string;
  scope?: string;
}): Promise<SandboxEndpoint | null> {
  return sandboxEndpointFor(await routeOf(target), undefined, target.subject);
}

/** A request body as the worker gets it: without the route, which is the client's business alone. */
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
 * What the worker CAN do, as it reports on `/health` (apps/worker-sandbox
 * features.ts): a feature is served only where the worker is able AND the
 * organization has turned it on (org settings, admin → Settings → Sandbox).
 * `scripts` is three-valued because the worker may have an interpreter but
 * no way to start a run without a network; whether such a run is allowed
 * is the organization's `sandboxScriptsAllowNetwork`.
 */
export interface SandboxCapabilities {
  browser: boolean;
  charts: boolean;
  workspaces: boolean;
  services: boolean;
  scripts: 'isolated' | 'network_only' | 'none';
  /** A chat's tool scripts (execute_tools); 'none' on a worker from before them. */
  toolScripts: 'isolated' | 'network_only' | 'none';
}

const CAPABILITIES_TTL_MS = 60_000;
let capabilitiesCache: { at: number; value: SandboxCapabilities | null } | null = null;
let capabilitiesRefresh: Promise<SandboxCapabilities | null> | null = null;

/** Test-only: forget what the worker last said. */
export function resetSandboxCapabilitiesForTests(): void {
  capabilitiesCache = null;
  capabilitiesRefresh = null;
}

function parseCapabilities(value: unknown): SandboxCapabilities | null {
  if (!isRecord(value) || !isRecord(value.capabilities)) return null;
  const caps = value.capabilities;
  const scripts = caps.scripts;
  const toolScripts = caps.toolScripts;
  return {
    browser: caps.browser === true,
    charts: caps.charts === true,
    workspaces: caps.workspaces === true,
    services: caps.services === true,
    scripts:
      scripts === 'isolated' || scripts === 'network_only' || scripts === 'none' ? scripts : 'none',
    toolScripts:
      toolScripts === 'isolated' || toolScripts === 'network_only' ? toolScripts : 'none',
  };
}

/** Ask the worker's /health what it can do; null when it cannot be asked or does not say. */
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
 * The worker's capabilities, remembered for a minute so a page or a tool
 * catalog does not ask on every call. Null until the worker has answered
 * once; a caller treats null as "capable" (the worker's own 503 is the
 * backstop), so a worker that is slow to answer withholds nothing.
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
 * Which sandbox features this organization gets: each is the org's own
 * switch AND the worker's ability, with the worker configured at all.
 * `scriptsNetworkShared` is the one degraded mode: scripts served on the
 * worker's network because it cannot isolate one and the org accepted
 * that — the tool's description and every result say so.
 */
export interface SandboxFeatures {
  browser: boolean;
  charts: boolean;
  workspaces: boolean;
  services: boolean;
  scripts: boolean;
  scriptsNetworkShared: boolean;
  /** Tool scripts (execute_tools): the scripts switch, on a worker that runs them. */
  toolScripts: boolean;
}

const NO_FEATURES: SandboxFeatures = {
  browser: false,
  charts: false,
  workspaces: false,
  services: false,
  scripts: false,
  scriptsNetworkShared: false,
  toolScripts: false,
};

export async function sandboxFeatures(): Promise<SandboxFeatures> {
  if (!sandboxConfig()) return NO_FEATURES;
  const settings = await getOrgSettings();
  // A settings outage opens nothing: closed, never open.
  if (!settings.ok) return NO_FEATURES;
  const org = settings.val;
  // Nothing on means nothing to serve: the worker is not asked what it can do.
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
    // Built in: no switch of the organization's turns tool scripts on or
    // off, since a program reaches nothing but the tools its caller already
    // has. A worker that does not say (an older one, or none asked) runs
    // none, and one that cannot cut a run off from its own network runs
    // them only for an organization that accepted that.
    toolScripts:
      caps?.toolScripts === 'isolated' ||
      (caps?.toolScripts === 'network_only' && org.sandboxScriptsAllowNetwork),
  };
}

/** Whether this organization gets the sandbox browser (sandbox_browser_* tools). */
export async function sandboxBrowserEnabled(): Promise<boolean> {
  return (await sandboxFeatures()).browser;
}

/** Whether this organization gets charts (sandbox_render_chart, chat_write_chart). */
export async function sandboxChartsEnabled(): Promise<boolean> {
  return (await sandboxFeatures()).charts;
}

/** Whether this organization gets code workspaces (the Code section, the code_* tools). */
export async function sandboxWorkspacesEnabled(): Promise<boolean> {
  return (await sandboxFeatures()).workspaces;
}

/** Whether this organization gets code space services (needs workspaces). */
export async function sandboxServicesEnabled(): Promise<boolean> {
  return (await sandboxFeatures()).services;
}

/** Whether to offer sandbox_run_python to this organization at all. */
export async function sandboxScriptsServed(): Promise<boolean> {
  return (await sandboxFeatures()).scripts;
}

/** Whether to offer execute_tools to this organization at all. */
export async function sandboxToolScriptsServed(): Promise<boolean> {
  return (await sandboxFeatures()).toolScripts;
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
    // A non-JSON failure body: keep the generic tag.
  }
  return { ok: false, err: { kind: 'op', type, message, status: response.status } };
}

/**
 * Retrying a call the worker never took. A worker restarting — a deploy,
 * a crash and its restart — refuses or resets connections for a few
 * seconds and answers 503 `shutting_down` while it drains; a read made
 * in that window would otherwise reach the model as "could not be
 * reached" and cost it a turn to try again. The delays add up to about
 * seven seconds, a container restart's worth. Only a call the caller
 * says is safe to repeat (`retry`): a read, never a command or a write,
 * which may have started before the connection dropped.
 */
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000];
let retryDelay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Test hook: the wait between retries, without real time passing. */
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

/** A fetch that never reached the worker's handler: refused, reset, or the socket gone. Not a timeout: that request may be running. */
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
  // Whose instance: the call's route when its target names one, else its subject.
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
      // The caller's instance did not answer: the next call looks again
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
  // Copy into a plain ArrayBuffer: BodyInit does not accept a view over a
  // possibly-shared buffer, and the copy is bounded by the org's upload cap.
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

// ─── The browser ────────────────────────────────────────────────────────────

/** Where a browser session's page is after a verb, and what is on it. */
export interface WireBrowserPage {
  url: string;
  title: string;
  /** The rendered snapshot — headings, text, and [eN]-ref'd interactive elements. */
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

/** A type step's secret reference: which stored secret, which field — never a value. */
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
 * One step of a sandbox_browser_run, as the wire carries it — the same
 * shape @renkei/connector-sandbox's `BrowserStep` validates on the worker,
 * spelled out here so this dependency-free package needs no import for it.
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

/** How far a run got, the page it ended on, and what stopped it. */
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

// ─── Browser secrets ────────────────────────────────────────────────────────

/** One secret as the worker describes it: never a value, never the passphrase. */
export interface WireSandboxSecret {
  id: string;
  name: string;
  fields: string[];
  hosts: string[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  /** ISO time the worker's in-memory key lapses; null when locked. */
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
 * Seal a new secret on the worker. The passphrase is optional: absent, the
 * worker generates one and returns it HERE, once — the only time any
 * Renkei response ever carries it. The values travel to the worker over
 * the internal seam and nowhere else.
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

// ─── Code workspaces ────────────────────────────────────────────────────────

/** One workspace as the worker describes it — dates as ISO strings. */
export interface WireWorkspace {
  id: string;
  provider: string;
  repoFullName: string;
  /** The base clone a worktree hangs off; null for a clone. */
  parentId: string | null;
  branch: string;
  status: 'cloning' | 'ready' | 'failed';
  error: string | null;
  sizeBytes: number;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  /** The worker instance that answered, when it says; two of them behind one address is a deployment fault this makes visible. */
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
 * Workspace verbs that only read, retried through a worker restart (see
 * callOp). Everything else — a write, an edit, a command, git — runs
 * once: repeating it after a dropped connection could do it twice.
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
 * Start a clone. The worker answers at once with the row in `cloning`;
 * the clone itself runs on the worker, and `sbWorkspaceGet`/`sbWorkspaceList`
 * report when it is `ready` (or `failed`, with why). `gitProxy` is where
 * git goes instead of the host for the one clone — a delegate ticket the
 * web app asked for on the person's behalf; the sandbox holds no
 * credential (docs/delegate-key-design.md).
 */
/**
 * Where a workspace's git goes instead of its host for one operation: the
 * delegate's git proxy, `url.<base>.insteadOf = <insteadOf>` in git's
 * terms (docs/delegate-key-design.md). The worker sets exactly that for
 * the one git process and keeps nothing.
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
    /** Directories to keep in the working tree (a sparse, cone-mode checkout); absent means all of it. */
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
 * A worktree of a ready base clone, on a new branch of its own — one per
 * chat working in a code space. Asked again for the same branch it
 * answers the worktree it already made. With a git proxy the remote is
 * fetched first so the branch starts where the remote is now; with
 * `startLocal` it starts at that local branch's last commit instead (a
 * sub-agent's worktree, off the chat's own branch).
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

/** How long a download of a checkout may stream before it is given up on — a zip of a big tree takes a while. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

export interface WireWorkspaceDownload {
  /** A file's own bytes, or a folder as a zip. */
  kind: 'file' | 'dir';
  contentType: string;
  /** Known for a file; a zip streams without one. */
  sizeBytes: number | null;
  body: ReadableStream<Uint8Array> | null;
}

/**
 * A file of the checkout as its bytes, or a folder (`path` '' for the
 * whole checkout) as a zip, streamed from the worker as it is made —
 * the person's offline copy. Its own fetch rather than `callOp`: the
 * usual request timeout would cut a long zip short.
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

/** An empty directory created in the checkout — mkdir -p semantics. */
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

/** How a piece of a file sent at an offset landed (`sbWorkspaceUploadPart`). */
export interface WireUploadPart {
  /** How much of the file the checkout's upload holds now. */
  offset: number;
  /** The file is whole and in the checkout. */
  done: boolean;
  /**
   * The piece did not start where the upload is and was not written;
   * `offset` says where the next one starts.
   */
  moved: boolean;
  created?: boolean;
}

/** Drops what has arrived of an upload in pieces to `path`; the checkout's files are not touched. */
export async function sbWorkspaceUploadCancel(
  target: SandboxTarget,
  input: { id: string; path: string }
): Promise<ClientResult<void>> {
  const result = await workspaceCall('upload-cancel', target, input);
  return result.ok ? { ok: true, val: undefined } : result;
}

/** One piece of a file may take this long: it is streamed, and a slow sender is not a dead one. */
const UPLOAD_PART_TIMEOUT_MS = 10 * 60_000;

/**
 * One piece of a file of any size, written at `offset` of the upload to
 * `path` as it arrives: `body` is passed on, never held. `total` is the
 * file's size; the piece that reaches it moves the file into the
 * checkout. The worker's count of what has arrived is the truth: a piece
 * that starts elsewhere comes back `moved` with where to carry on.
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
      // A streamed body is sent as it is read: Node asks for this to be said.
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
    // A 409 that is not about the offset (the checkout is still cloning) is a refusal like any other.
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
 * A file uploaded into the checkout as bytes — a person's gesture from the
 * space page, not the model's. The body is the file; the target, the
 * workspace and the destination path ride the query string.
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

/** A file or folder removed from the checkout — recursively for a folder. */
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

/** A file or folder renamed or moved within the checkout. */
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
  /** The worker was stopped (a restart, a deploy) while the command ran and killed it: not finished, run it again. */
  interrupted: boolean;
  truncated: boolean;
  durationMs: number;
  timeoutMs: number;
  sizeBytes: number;
  /** Variables whose sealed value no longer opens — named so the person can re-enter them. */
  unreadableEnv: string[];
}

/** Run one shell command in the workspace; a long command needs its own timeout, up to the worker's ceiling. */
export async function sbWorkspaceExec(
  target: SandboxTarget,
  input: { id: string; command: string; timeoutMs?: number },
  options: {
    /**
     * Ends the call early — a chat turn stopped while the command ran.
     * Dropping the connection is what tells the worker to kill the
     * command (workspace-endpoints.ts watches for it), so the process
     * does not run on after the person said stop.
     */
    signal?: AbortSignal;
  } = {}
): Promise<ClientResult<WireExecResult>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  // The client waits a little beyond the command's own limit: the worker
  // kills the process at timeoutMs and still has to answer.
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

/** An operation git has left half-done in the checkout. */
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
 * What a checkout's `git status` says has changed: its lines without the
 * branch header. The worker runs `git status --porcelain=v1 --branch`,
 * whose first line is always `## <branch>...` — there on a clean tree
 * too — so the status text itself is never empty and cannot be the test
 * of whether anything is uncommitted. This is: '' for a clean tree.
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
    /** `git status --porcelain=v1 --branch` as git printed it: never empty, the branch line is always there. */
    status: string;
    /** The changed files' lines alone (`workingTreeChanges`): '' when nothing is uncommitted. */
    changes: string;
    diff?: string;
    diffStat?: string;
    log?: string;
    /** A rebase or merge left half-done, when one is (absent on an older worker's answer). */
    inProgress: WireGitOperation | null;
    /** Files still in conflict. */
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
 * The working tree against HEAD: one unified diff (untracked files
 * included, each against nothing) and per-file line counts. `context`
 * is the lines around each hunk; `paths` narrows to some files.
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

/** One commit as the worker describes it (the `git-show` verb). */
export interface WireCommit {
  sha: string;
  shortSha: string;
  subject: string;
  /** The commit message past its subject line and the blank line after it, if any. */
  body: string;
  author: string;
  /** ISO 8601, as git wrote it. */
  date: string;
  parents: string[];
}

/**
 * One commit of the checkout by its hash (or a prefix): its header, its
 * diff against its parent with per-file counts, and where it stands —
 * `pushed` when a remote branch holds it, `inHead` when the current
 * branch's history does. `statOnly` skips the diff text.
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
    /** Replace the remote branch (after a rebase), only while it is still where this checkout last saw it. Never a plain force. */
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
 * Every uncommitted change on the checkout discarded — `git reset --hard`
 * plus `git clean -fd`. Irreversible; the caller has already confirmed.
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

// ─── The rest of git ────────────────────────────────────────────────────────

export interface WireLogEntry {
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  email: string;
  date: string;
  /** Branch and tag names at this commit. */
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
 * The history as records: `ref` a revision or a range (`main..HEAD`),
 * `paths` to narrow it to some files, `grep` and `author` to filter,
 * `max`/`skip` to page. `all` walks every branch instead of `ref`.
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

/** Fetch origin (one branch, or all of it) with the person's own access; `prune` drops remote branches that are gone. */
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
 * Branches: `list` answers the local ones (with their upstreams) and the
 * remote-tracking ones; `create` makes one at `start` (default HEAD);
 * `switch` checks one out — a remote branch by its short name becomes a
 * tracking branch, `create` makes a new one at `start` first; `delete`
 * removes a local branch, `force` even when unmerged.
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

/** How a rebase or merge stands after a step: done, or stopped on conflicts to resolve. */
export interface WireGitOperationOutcome {
  branch: string;
  /** The operation finished (or there was nothing to do). */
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
 * Rebase the current branch: `start` onto a revision (fetch first for a
 * remote one), then — when it stops on conflicts — `continue` after the
 * files are fixed and staged, `skip` the commit, or `abort` back to
 * where it was. Reapplied commits are committed as `author`.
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

/** Merge a revision into the current branch; the same continue/abort shape as a rebase when it stops on conflicts. */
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
 * Move the branch (`soft` keeps the index, `mixed` the working tree,
 * `hard` nothing, `keep` the uncommitted work) to `target` (default
 * HEAD); with `paths`, unstage those files instead.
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

/** Stashes: list, push (the work away, `includeUntracked` for new files, `paths` for some), pop/apply/drop/show by position. */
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

/** Untracked files and folders removed (`dryRun: false`) or only named (the default); `ignored` takes ignored ones too. */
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

/** The sparse checkout: `list` what is kept, `set`/`add` directories (cone mode unless `cone: false`), `disable` for the whole tree. */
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

// ─── Workspace environment secrets ──────────────────────────────────────────

/** One variable as the worker describes it: the name and when — never the value. */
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

/** Set (or replace) one variable. The value travels to the worker over the internal seam and nowhere else. */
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
 * Replace the whole set — a pasted .env file. Every name given is set,
 * every name absent is removed; the worker refuses the lot if any entry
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

// ─── Code space services ──────────────────────────────────────────────────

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

/** The space's services, each checked against the engine as it is listed. */
export async function sbServiceList(target: SandboxTarget): Promise<ClientResult<WireService[]>> {
  const result = await callJson('services/list', { ...target });
  if (!result.ok) return result;
  const services = servicesOf(result.val);
  return services ? { ok: true, val: services } : malformed();
}

/**
 * Start a service: pull the image (against the organization's rules),
 * run it beside the checkout, answer where it is. A pull can take
 * minutes, so this waits well past the ordinary request timeout.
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

/** Stop a service: the container is stopped and removed with its data; the name is free again. */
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
 * One service's recent lines, each stamped by the engine (the stamp is
 * what to pass as `since` next time). `since` is such a stamp or a
 * duration back from now (`5m`); `match` keeps only lines a word or a
 * regular expression matches, case-insensitively.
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
  /** RFC 3339 with nanoseconds, as the engine stamps it; the cursor for the next tail. */
  at: string;
  line: string;
}

/**
 * Every service's recent lines in one time-ordered stream; with `since`
 * (the `at` of the last entry already shown, or a duration such as `5m`)
 * only what came after it, with `match` only the lines it keeps.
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

// ─── The organization's image rules ─────────────────────────────────────────

// ─── Previews: a checkout's own server, reached from outside ───────────────

export type WirePreviewStatus = 'starting' | 'running' | 'exited';

/** One of a preview's named ports: its number from the worker's pool and how it is reached. */
export interface WirePreviewPort {
  name: string;
  port: number;
  /** The port's share token, when the preview is public; null otherwise. */
  token: string | null;
  /** Where the web app serves this port — the public address when it has a token. */
  url: string;
  /** That address's path when the preview keeps it as the app's base path; null otherwise. */
  basePath: string | null;
}

export interface WirePreview {
  id: string;
  name: string;
  workspaceId: string;
  command: string;
  /** The ports, the first primary (`PORT`, the `…/app/` address). */
  ports: WirePreviewPort[];
  /** The first port's number, token and address, for a reader that wants one of each. */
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

/** A port a start asks for: its name, where the web app will serve it, and its share token when public. */
export interface PreviewPortRequest {
  name: string;
  url: string;
  token?: string;
}

/**
 * Start a server in the checkout and wait (up to `waitMs`, the worker's
 * ceiling applies) for its first port to accept connections. `ports`
 * names the ports it needs, first one primary, each with where the web
 * app will serve it — told to the process as RENKEI_PREVIEW_URL(_<NAME>);
 * the numbers come from the worker's pool. Answers which ports listen
 * yet, and the first lines either way.
 */
export async function sbPreviewStart(
  target: SandboxTarget,
  input: {
    id: string;
    name: string;
    command: string;
    ports: PreviewPortRequest[];
    /** Ask the server for each address's whole path: the app's base path is that path. */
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

/** Which instance holds each share token, as last found; a preview lives minutes, not days. */
const TOKEN_HOLDER_TTL_MS = 60_000;
const tokenHolders = new Map<string, { holder: SandboxEndpoint; until: number }>();

/** Test-only: forget which instance held which share token. */
export function resetPreviewTokenHoldersForTests(): void {
  tokenHolders.clear();
}

/**
 * The instance serving a share token's preview. A share link names no
 * caller, so there is no assignment to read: each live instance is asked
 * whether the token is one of its own, and the answer is remembered for
 * a minute. With one address to ask (no instance registered) that is
 * the answer; a token nobody holds goes to the first, which says so.
 */
async function tokenEndpoint(token: string): Promise<SandboxEndpoint | null> {
  const endpoints = await sandboxEndpoints();
  const first = endpoints[0];
  if (!first) return null;
  if (endpoints.length === 1) return first;
  const now = Date.now();
  const known = tokenHolders.get(token);
  // The holder as it was found, its own key and headers with it: behind
  // an orchestrator each sandbox has a key of its own.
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
 * Where the web app relays a browser's request to a preview: the
 * worker's proxy path for a member's request (the subject rides a
 * header) — the first port, or a named one — or for a port's share
 * token, with the headers the worker needs. `path` is what follows the
 * preview's own prefix, query included. `bare` says the browser's address
 * ended at the prefix with no slash after it, which the worker passes on
 * to a preview that keeps its base path.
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
 * Add a rule (no id) or change one (with its id). A registry credential
 * travels to the worker over the internal seam and nowhere else; on a
 * change, an absent credential leaves the stored one alone and
 * `clearCredential` removes it. `dropped` says what the worker took off
 * the pattern (a tag, a digest) to make a rule of it.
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

/** Put the seeded public images back, leaving what the organization added or kept. */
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

/**
 * One shared mapping from a client error to a model-facing refusal, so
 * every sandbox_* tool and every batch-pipeline caller phrases the same
 * failure the same way.
 */
// ─── Scripts over staged files ──────────────────────────────────────────────

export interface WireScriptInput {
  id: string;
  filename: string;
  /** The path the script saw the file at, relative to its working directory (`in/<name>`). */
  path: string;
  sizeBytes: number;
}

export interface WireScriptResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** The worker was stopped (a restart, a deploy) while the script ran and killed it: not finished, run it again. */
  interrupted: boolean;
  truncated: boolean;
  durationMs: number;
  timeoutMs: number;
  inputs: WireScriptInput[];
  /** What the script left in `out/`, now staged. */
  outputs: WireSandboxFile[];
  /** What it left there that could not be staged, and why. */
  skippedOutputs: { filename: string; reason: string }[];
  /** False on a worker that cannot make a network namespace: the script had the container's network. */
  networkIsolated: boolean;
  /** False on an unprivileged worker: the script ran as the worker's own user. */
  uidIsolated: boolean;
}

/**
 * Run a Python script on the worker over the caller's staged files; a
 * long run needs its own timeout, up to the worker's ceiling. Never
 * retried: the script may have started before a connection dropped.
 */
export async function sbRunScript(
  target: SandboxTarget,
  input: { code: string; files?: string[]; timeoutMs?: number },
  options: {
    /**
     * Ends the call early — a chat turn stopped while the script ran.
     * Dropping the connection is what tells the worker to kill it
     * (script-endpoints.ts watches for it), so the process does not run
     * on after the person said stop.
     */
    signal?: AbortSignal;
  } = {}
): Promise<ClientResult<WireScriptResult>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  // The client waits a little beyond the script's own limit: the worker
  // kills the process at timeoutMs, stages what it wrote, and answers.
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

/** One tool call a running tool script asked for. */
export interface WireToolScriptCall {
  id: number;
  tool: string;
  args: Record<string, unknown>;
  /** The step of the program the call was made in (`run.step`), when it names its steps. */
  step?: string;
}

/** A step of a tool script as it changes (@renkei/connector-sandbox's ToolScriptStep). */
export interface WireToolScriptStep {
  key: string;
  name: string;
  state: 'working' | 'done' | 'failed' | 'kept';
  value?: unknown;
  unsaved?: boolean;
  error?: string;
}

/** What a tool answered, as the script sees it (@renkei/connector-sandbox's ToolScriptAnswer). */
export interface WireToolScriptAnswer {
  text: string;
  data: unknown;
  isError: boolean;
}

export interface WireToolScriptResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  interrupted: boolean;
  truncated: boolean;
  durationMs: number;
  timeoutMs: number;
  /**
   * Why it was asked to stop before it was done — the caller's stop, its
   * time limit, its last call — or null. A script asked to stop may still
   * have returned what it had.
   */
  stopped: 'stopped' | 'time' | 'calls' | null;
  /** Tool calls the script asked for. */
  calls: number;
  /** What the script returned; absent when it returned nothing. */
  returned?: unknown;
  networkIsolated: boolean;
  uidIsolated: boolean;
}

/**
 * Run a chat's tool script on the worker (apps/worker-sandbox,
 * tool-scripts.ts). The worker has no network to call a tool with and no
 * token to call it as: each call the script asks for arrives here as a
 * line of the response, `onCall` makes it, and its answer is posted back
 * to the same instance. Calls the script made side by side are handed to
 * `onCall` side by side. Never retried.
 *
 * `stop` asks the script to end and waits for it: the worker tells the
 * program, gives it a few seconds to return what it has, and the outcome
 * comes back as any run's does, with what it printed and returned. The
 * `signal` is for a caller that is itself going away: the script is
 * killed and nothing is read.
 */
export async function sbRunToolScript(
  target: SandboxTarget,
  input: {
    code: string;
    timeoutMs?: number;
    /** What an earlier run kept at its checkpoints: those steps are not run again. */
    saved?: Record<string, unknown>;
  },
  options: {
    onCall(call: WireToolScriptCall): Promise<WireToolScriptAnswer>;
    /** A step started, ended, or was taken from `saved`; told in the order they happened. */
    onStep?(step: WireToolScriptStep): void;
    stop?: AbortSignal;
    signal?: AbortSignal;
  }
): Promise<ClientResult<WireToolScriptResult>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  // The worker's own clock ends the script; this one is for a worker that
  // no longer answers at all.
  const wait = (input.timeoutMs ?? 120_000) + 2 * 60_000;
  const timeout = AbortSignal.timeout(wait);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  const headers = { ...sandboxAuthHeaders(cfg), 'content-type': 'application/json' };
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/v1/scripts/tools/run`, {
      method: 'POST',
      headers,
      body: wireBody({ ...target, ...input }),
      signal,
    });
  } catch (error) {
    if (options.signal?.aborted) return unreachable('The script was stopped.');
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  if (!response.body) return malformed();

  const answer = async (runId: string, call: WireToolScriptCall): Promise<void> => {
    let result: WireToolScriptAnswer;
    try {
      result = await options.onCall(call);
    } catch (error) {
      result = {
        text: `${call.tool} failed: ${error instanceof Error ? error.message : String(error)}`,
        data: null,
        isError: true,
      };
    }
    // A failed post leaves the script waiting on this call until its own
    // clock ends it; there is nobody else to tell.
    await fetch(`${cfg.url}/v1/scripts/tools/answer`, {
      method: 'POST',
      headers,
      body: wireBody({ ...target, runId, id: call.id, result }),
      signal,
    }).catch(() => undefined);
  };

  // The stop is sent once the run has a name; asked before that, it waits for it.
  let runId: string | null = null;
  let stopSent = false;
  const sendStop = (): void => {
    if (runId === null || stopSent || !options.stop?.aborted) return;
    stopSent = true;
    void fetch(`${cfg.url}/v1/scripts/tools/stop`, {
      method: 'POST',
      headers,
      body: wireBody({ ...target, runId }),
      signal,
    }).catch(() => undefined);
  };
  options.stop?.addEventListener('abort', sendStop, { once: true });

  let done: Record<string, unknown> | null = null;
  let failure: string | null = null;
  const take = (line: string): void => {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(message)) return;
    if (message.type === 'started' && typeof message.runId === 'string') {
      runId = message.runId;
      sendStop();
    } else if (message.type === 'done') done = message;
    else if (
      message.type === 'step' &&
      typeof message.key === 'string' &&
      (message.state === 'working' ||
        message.state === 'done' ||
        message.state === 'failed' ||
        message.state === 'kept')
    ) {
      try {
        options.onStep?.({
          key: message.key,
          name: str(message.name) || message.key,
          state: message.state,
          ...('value' in message ? { value: message.value } : {}),
          ...(message.unsaved === true ? { unsaved: true } : {}),
          ...(typeof message.error === 'string' ? { error: message.error } : {}),
        });
      } catch {
        // Keeping a step is the caller's; a fault there does not end the run.
      }
    } else if (message.type === 'failed') failure = str(message.message) || 'The script failed.';
    else if (
      message.type === 'call' &&
      typeof message.runId === 'string' &&
      typeof message.id === 'number' &&
      typeof message.tool === 'string'
    ) {
      void answer(message.runId, {
        id: message.id,
        tool: message.tool,
        args: isRecord(message.args) ? message.args : {},
        ...(typeof message.step === 'string' ? { step: message.step } : {}),
      });
    }
  };
  try {
    const decoder = new TextDecoder();
    let pending = '';
    const reader = response.body.getReader();
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      pending += decoder.decode(chunk.value, { stream: true });
      for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
        take(pending.slice(0, end));
        pending = pending.slice(end + 1);
      }
    }
    if (pending.trim()) take(pending);
  } catch (error) {
    if (options.signal?.aborted) return unreachable('The script was stopped.');
    return unreachable(error instanceof Error ? error.message : String(error));
  } finally {
    options.stop?.removeEventListener('abort', sendStop);
  }
  if (failure !== null) return unreachable(failure);
  // The stream ended with no outcome: the worker went away mid-run.
  if (done === null) return unreachable('The sandbox service stopped answering mid-script.');
  const value: Record<string, unknown> = done;
  const num = (raw: unknown) => (typeof raw === 'number' ? raw : 0);
  return {
    ok: true,
    val: {
      exitCode: typeof value.exitCode === 'number' ? value.exitCode : null,
      signal: optStr(value.signal) ?? null,
      stdout: str(value.stdout),
      stderr: str(value.stderr),
      timedOut: value.timedOut === true,
      interrupted: value.interrupted === true,
      truncated: value.truncated === true,
      durationMs: num(value.durationMs),
      timeoutMs: num(value.timeoutMs),
      stopped:
        value.stopped === 'stopped' || value.stopped === 'time' || value.stopped === 'calls'
          ? value.stopped
          : null,
      calls: num(value.calls),
      ...('returned' in value ? { returned: value.returned } : {}),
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
    // The orchestrator, answering for a sandbox it could not bring up (routing.ts).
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

// ─── Notebook kernels (the code pane's notebooks) ───────────────────────────

/** The Python a notebook's cells run in. */
export interface WireKernel {
  /** A real Jupyter kernel in the checkout's environment, or the worker's built-in runner. */
  engine: 'kernel' | 'builtin';
  /** The Python's version ("3.11.2"). */
  python: string;
  /** The sandbox instance holding it, as that instance names itself; '' from a worker that does not say. */
  instance: string;
}

export interface WireKernelRun {
  kernel: WireKernel;
  /** This run started the kernel: nothing earlier cells defined is there. */
  started: boolean;
  /**
   * When this run started the kernel: what the answering worker knows became
   * of the notebook's last one — 'idle' (reaped unused), 'ended' (exited,
   * crashed or closed) — or null when that worker never had one.
   */
  previous: 'idle' | 'ended' | null;
  /** How long the answering worker has been up, to tell a restart from another replica. */
  workerUptimeMs: number;
  /** The cell's outputs in nbformat's own shapes, as a notebook stores them. */
  outputs: unknown[];
  executionCount: number | null;
  /** The cell ran without raising. */
  succeeded: boolean;
  /** The cell was interrupted by its time limit. */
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
 * Run one cell in the kernel of the notebook at `path` (started when it
 * has none). The call lasts as long as the cell: the worker interrupts a
 * cell at `timeoutMs` and still answers, so the client waits a little
 * past that. A caller that goes away does not stop the cell — that is
 * `sbKernelInterrupt`.
 */
export async function sbKernelExecute(
  target: SandboxTarget,
  input: { id: string; path: string; code: string; timeoutMs?: number }
): Promise<ClientResult<WireKernelRun>> {
  const cfg = await endpointFor(target);
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  // The cell's own limit, the interrupt's grace, and a first start's time on top.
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
  // The worker begins its answer before the cell ends (to keep the call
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

/** The notebook's kernel, when it has a live one. */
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

/** Stop the cell the notebook's kernel is running; the kernel and its state stay. False when there is no kernel. */
export async function sbKernelInterrupt(
  target: SandboxTarget,
  input: { id: string; path: string }
): Promise<ClientResult<boolean>> {
  const called = await callJson('workspaces/kernel/interrupt', { ...target, ...input });
  if (!called.ok) return called;
  return { ok: true, val: isRecord(called.val) && called.val.interrupted === true };
}

/** End the notebook's kernel and everything it holds. False when there was none. */
export async function sbKernelClose(
  target: SandboxTarget,
  input: { id: string; path: string }
): Promise<ClientResult<boolean>> {
  const called = await callJson('workspaces/kernel/close', { ...target, ...input });
  if (!called.ok) return called;
  return { ok: true, val: isRecord(called.val) && called.val.closed === true };
}

// ─── Language servers (the code pane's editor) ──────────────────────────────

/** A language server session the worker runs for one editor in one checkout. */
export interface WireLspSession {
  id: string;
  server: string;
  workspaceId: string;
  /** The checkout as the server names it; every document URI is under it. */
  rootUri: string;
  /** The server's `initialize` capabilities, verbatim, for the editor to register from. */
  capabilities: unknown;
  serverInfo: unknown;
  /** The editor already had this server and got it back rather than a new one. */
  reused: boolean;
}

/** Which language servers the worker can start (the registry's ids). */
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

/** One message from the editor to its server; the worker checks it and answers 202. */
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
 * The server's messages to the editor: the worker's text/event-stream,
 * handed over as the bytes arrive for the route to relay. No timeout —
 * the stream lives as long as the editor is open — but `signal` ends it
 * the moment the browser goes.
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

/**
 * What changes in a checkout, as the worker's own text/event-stream
 * (files-watch.ts there), until `signal` ends it. Goes only to a sandbox
 * that is up: following one neither wakes it nor keeps it awake, so an
 * `op` of type `asleep` is an ordinary answer.
 */
export async function sbWorkspaceWatch(
  target: SandboxTarget,
  input: { id: string },
  signal: AbortSignal
): Promise<ClientResult<ReadableStream<Uint8Array>>> {
  if (!sandboxConfig()) return { ok: false, err: { kind: 'unconfigured' } };
  const cfg = await awakeSandboxEndpoint(await routeOf(target));
  if (!cfg) {
    return {
      ok: false,
      err: { kind: 'op', type: 'asleep', message: 'The sandbox is not running.', status: 409 },
    };
  }
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/v1/workspaces/watch`, {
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

// ─── Charts ─────────────────────────────────────────────────────────────────

/** A chart render request as the worker takes it; see @renkei/connector-sandbox's parseChartRequest for the bounds. */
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
    // A header nobody encoded; keep the default.
  }
  return {
    width: Number.isFinite(width) ? width : 0,
    height: Number.isFinite(height) ? height : 0,
    diagramType,
  };
}

/** Render a chart and answer its bytes — for a caller that keeps them itself (the chat). */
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

/** Render a chart and stage it as a scratch-space file — for sandbox_render_chart. */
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

// ── Web crawls (/v1/crawls/*) ─────────────────────────────────────────────
// One staged sandbox_browser_crawl starts a crawl the worker runs in the
// background (apps/worker-sandbox/src/crawler.ts); these read it back.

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
  /** Only from sbCrawlPages; null when the page failed or did not open. */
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

/** Name a crawl by id, or a saved recipe (its last crawl) by name. */
export interface CrawlRef {
  crawlId?: string;
  recipe?: string;
}

/** Start a crawl from a plan, or from a saved recipe; `saveAs` keeps the recipe by name. */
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

/** One crawl and its page list (waiting up to `waitMs` for it to finish). */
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

/** Recent crawls and saved recipes. */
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

/** Pages' content: text and tables as rows, by URL or by position. */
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
