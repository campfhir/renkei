/**
 * The sandbox worker's HTTP surface — how the web app reaches the agent
 * scratch space without a request handler ever touching the scratch disk
 * itself. Plain node:http, the worker-fileshares shape: a handful of POST
 * endpoints plus a health check, no framework.
 *
 * Two rules shape everything here, same as worker-fileshares:
 *
 *  - The bearer key is the trust boundary. Callers holding
 *    SANDBOX_WORKER_API_KEY are the web app, which has already
 *    authenticated its caller (`subject`) — every operation is scoped to
 *    that person's own staged files. No key configured means no service —
 *    fail closed, never open.
 *  - File bytes travel as raw request/response bodies (read answers
 *    octet-stream, write and fetch accept/produce it), never as
 *    JSON-wrapped base64.
 *
 * `/v1/fetch` and the `/v1/browser/*` verbs are the endpoints that reach
 * outside this process: fetch pulls a caller-supplied URL itself (through
 * @renkei/connector-sandbox's SSRF guard) so the model never has to see or
 * generate the bytes, and the browser verbs drive this worker's own
 * headless Chromium (browser.ts — behind an egress proxy that applies the
 * same guard to every connection). Every write path — fetch, write, and a
 * browser screenshot alike — enforces the per-file cap AND the per-caller
 * quota, and aborts mid-stream rather than buffering an oversized source in
 * full.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { getOrgSettings } from '@renkei/settings';
import {
  assertSafeHttpsUrl,
  guardedFetch,
  BlockedUrlError,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_BATCH_MAX_FILE_BYTES,
  LSP_MESSAGE_MAX_BYTES,
  TOOL_SCRIPT_MAX_SAVED_BYTES,
  UPLOAD_MAX_BYTES,
  validateFilename,
  parseChartRequest,
  chartFilename,
  chartMediaType,
  type SandboxFileSummary,
} from '@renkei/connector-sandbox';
import {
  generatePassphrase,
  sealSecretFields,
  secretTtlMs,
  snapshotCharsOf,
  unlockWindowMs,
  validatePassphrase,
  validateSecretFields,
  validateSecretHosts,
  validateSecretName,
  SECRET_MAX_PER_SUBJECT,
  type BrowserPageState,
  type BrowserRunResult,
  type SandboxSecretSummary,
} from '@renkei/connector-sandbox';
import * as disk from './disk';
import * as store from './store';
import { scopeOf } from './scope';
import * as secretsStore from './secrets-store';
import { BrowserOpError, type BrowserErrorType, type BrowserTarget } from './browser';
import { ChartRenderError, type ChartErrorType, type ChartVerbs } from './charts';
import { SecretVault } from './secret-vault';
import { secretSummary } from './secrets';
import { getWorkspacesRoot, interruptRunningProcesses, orphanedByNow } from './workspaces';
import { ARCHIVE_CONTENT_TYPE, readArchive, writeArchive } from './archive';
import { createWorkspaceHandlers } from './workspace-endpoints';
import { createServiceHandlers } from './service-endpoints';
import { createPreviewHandlers } from './preview-endpoints';
import { PreviewManager } from './previews';
import { createScriptHandlers } from './script-endpoints';
import { createCrawlHandlers } from './crawl-endpoints';
import type { Crawler } from './crawler';
import type { CrawlStore } from './crawl-store';
import { expiryFromNow, quotaHeadroom } from './staging';
import type { ServiceManager } from './services';
import type { ScriptRunner } from './scripts';
import type { ToolScriptRunner } from './tool-scripts';
import { orgSandboxFeatures, type OrgFeaturesLookup, type SandboxCapabilities } from './features';
import type { NetworkIsolation } from './workspaces';
import type { LspSessions } from './lsp-sessions';
import type { KernelSessions } from './kernel-sessions';
import type { Inflight } from './inflight';
import { logger } from './logger';
import { logErrorResponse, withRequestScope } from './request-log';
import { isRecord } from '@renkei/guards';

/**
 * The browser verbs the HTTP surface dispatches to — structurally the
 * BrowserSessions class, named as an interface so the server can be
 * exercised against a scripted double without launching anything.
 */
export interface BrowserVerbs {
  sessionCount(): number;
  navigate(target: BrowserTarget, url: string, maxChars: number): Promise<BrowserPageState>;
  snapshot(target: BrowserTarget, maxChars: number): Promise<BrowserPageState>;
  click(target: BrowserTarget, ref: unknown, maxChars: number): Promise<BrowserPageState>;
  type(
    target: BrowserTarget,
    ref: unknown,
    text: unknown,
    submit: boolean,
    maxChars: number,
    secret?: unknown
  ): Promise<BrowserPageState>;
  select(
    target: BrowserTarget,
    ref: unknown,
    values: unknown,
    maxChars: number
  ): Promise<BrowserPageState>;
  press(target: BrowserTarget, key: unknown, maxChars: number): Promise<BrowserPageState>;
  scroll(target: BrowserTarget, input: unknown, maxChars: number): Promise<BrowserPageState>;
  back(target: BrowserTarget, maxChars: number): Promise<BrowserPageState>;
  run(target: BrowserTarget, steps: unknown, maxChars: number): Promise<BrowserRunResult>;
  screenshot(
    target: BrowserTarget,
    fullPage: boolean
  ): Promise<{ bytes: Buffer; url: string; title: string }>;
  close(target: BrowserTarget): Promise<boolean>;
}

export interface SandboxServerDeps {
  /** Accepted bearer keys; empty means every request is refused. */
  apiKeys: string[];
  /**
   * Whether the orchestrator made this worker's machine for one scope.
   * Only then does it pack and unpack what it holds (archive.ts): on a
   * worker many callers share, that would be everyone's.
   */
  orchestrated?: boolean;
  /** The directories an archive holds; the data and workspaces roots unless a test says otherwise. */
  archiveRoots?: () => string[];
  /** The per-tenant per-file ceiling (the org's attachment limit). */
  maxFileBytes?: () => Promise<number>;
  /**
   * What this worker CAN do (index.ts finds it once at boot; features.ts
   * explains the two-part decision). Each is a capability, not a switch:
   * whether an organization gets the feature is `orgFeatures` per request.
   */
  /** The browser; null/absent answers every browser verb 503. */
  browser?: BrowserVerbs | null;
  /** The secret vault; the server makes its own (in-memory) when not given (tests share one with the browser). */
  vault?: SecretVault;
  /** The chart renderer; null/absent answers every chart verb 503. */
  charts?: ChartVerbs | null;
  /** Commands can be run for a caller here (not root, or root that can drop to a uid); off answers every workspace and env verb 503. */
  workspaces?: boolean;
  /** The previews (long-running servers in a checkout); the server makes its own when not given. */
  previews?: PreviewManager;
  /**
   * The manager over the Docker engine, or null, which answers every
   * service verb 503. A running service's variables join the environment
   * of every command a space runs (workspace-endpoints.ts).
   */
  services?: ServiceManager | null;
  /** The language server sessions behind `workspaces/lsp/*`; made here when not given (tests script one). */
  lsp?: LspSessions;
  /** The notebook kernels behind `workspaces/kernel/*`; made here when not given. */
  kernels?: KernelSessions;
  /** This instance's note of what it is doing, for explaining an unannounced death (inflight.ts). */
  inflight?: Inflight;
  /**
   * The runner that copies a caller's files into a throwaway directory and
   * runs their Python there as their own uid (scripts.ts), or null when
   * this worker has no interpreter, which answers the script verb 503.
   */
  scripts?: ScriptRunner | null;
  /**
   * The runner behind `scripts/tools/*`: a chat's tool script, on this
   * worker's own Node (tool-scripts.ts), or null when this worker cannot
   * run commands at all.
   */
  toolScripts?: ToolScriptRunner | null;
  /** The background crawler and its store (`/v1/crawls/*`); absent answers 503. */
  crawler?: Crawler | null;
  crawlStore?: CrawlStore | null;
  /** How the runner starts a run with no network; null means every run would have this container's. */
  scriptsNetworkIsolation?: NetworkIsolation | null;
  uidIsolation?: SandboxCapabilities['uidIsolation'];
  /** Why a capability is missing, for /health and the 503s. */
  capabilityProblems?: SandboxCapabilities['problems'];
  /** The organization's switches; the real settings lookup unless a test stands one in. */
  orgFeatures?: OrgFeaturesLookup;
  /**
   * How `/v1/fetch` reaches a URL: the guarded fetch by default — every
   * redirect re-checked, every hop dialled at the address it verified
   * (@renkei/connector-sandbox guarded-fetch.ts). Tests stand in one.
   */
  fetchUrl?: (url: string, init: { signal: AbortSignal }) => Promise<Response>;
}

const MAX_JSON_BYTES = 1_048_576;
const FETCH_TIMEOUT_MS = 60_000;
const SWEEP_INTERVAL_MS = 5 * 60_000;
const SWEEP_BATCH = 100;
/** How long an archive may take to arrive and be unpacked: what the orchestrator gives its own side (archive.ts there). */
const RESTORE_REQUEST_TIMEOUT_MS = 60 * 60_000;
const SOURCE_PATTERN = /^[a-zA-Z0-9:_.-]{1,255}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A batchId string from the wire, or null when absent/malformed. */
function batchIdOf(value: unknown): string | null {
  return typeof value === 'string' && UUID_PATTERN.test(value) ? value : null;
}

export async function orgMaxFileBytes(): Promise<number> {
  const settings = await getOrgSettings();
  return settings.ok ? settings.val.maxAttachmentBytes : DEFAULT_MAX_FILE_BYTES;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function authorized(request: IncomingMessage, keys: string[]): boolean {
  if (keys.length === 0) return false;
  // Behind an ingress that takes `authorization` for its own token and
  // strips it (Entra, on an Azure sandbox's port), the key rides its own
  // header. Either is the same secret.
  const own = request.headers['x-sandbox-key'];
  const header = request.headers.authorization?.trim() ?? '';
  const bearer =
    header.length >= 8 && header.slice(0, 7).toLowerCase() === 'bearer '
      ? header.slice(7).trim()
      : '';
  const presented = (typeof own === 'string' ? own.trim() : '') || bearer;
  if (!presented) return false;
  return keys.some((key) => {
    const bufA = Buffer.from(presented);
    const bufB = Buffer.from(key);
    return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
  });
}

function readBody(request: IncomingMessage, cap: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    request.on('data', (chunk: Buffer) => {
      received += chunk.byteLength;
      if (received > cap) {
        request.removeAllListeners('data');
        request.removeAllListeners('end');
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  });
  response.end(payload);
}

function sendError(response: ServerResponse, status: number, type: string, message?: string): void {
  logErrorResponse(status, type, message);
  sendJson(response, status, { error: { type, message } });
}

function summaryWire(summary: SandboxFileSummary) {
  return {
    id: summary.id,
    filename: summary.filename,
    contentType: summary.contentType,
    sizeBytes: summary.sizeBytes,
    source: summary.source,
    batchId: summary.batchId,
    createdAt: summary.createdAt.toISOString(),
    expiresAt: summary.expiresAt.toISOString(),
  };
}

function targetOf(body: Record<string, unknown>): store.SandboxTarget | null {
  const subject = str(body.subject);
  const scope = scopeOf(body.scope);
  if (!subject || scope === null) return null;
  return scope ? { subject, scope } : { subject };
}

const CHART_ERROR_STATUS: Record<ChartErrorType, number> = {
  charts_unavailable: 503,
  invalid_diagram: 400,
  render_failed: 500,
  timeout: 504,
  too_large: 413,
};

const BROWSER_ERROR_STATUS: Record<BrowserErrorType, number> = {
  browser_unavailable: 503,
  blocked_url: 400,
  no_session: 409,
  bad_ref: 400,
  bad_request: 400,
  navigation_failed: 502,
  action_failed: 400,
  secret_unavailable: 403,
};

function secretWire(summary: SandboxSecretSummary) {
  return {
    id: summary.id,
    name: summary.name,
    fields: summary.fields,
    hosts: summary.hosts,
    createdAt: summary.createdAt.toISOString(),
    expiresAt: summary.expiresAt.toISOString(),
    lastUsedAt: summary.lastUsedAt ? summary.lastUsedAt.toISOString() : null,
    unlockedUntil: summary.unlockedUntil ? summary.unlockedUntil.toISOString() : null,
  };
}

function pageWire(state: BrowserPageState) {
  return {
    url: state.url,
    title: state.title,
    snapshot: state.snapshot,
    truncated: state.truncated,
  };
}

/**
 * The server, plus how it stops: `startDraining` turns every request away
 * with 503 `shutting_down` and kills the commands in flight so their
 * callers get an `interrupted` answer instead of a dropped socket
 * (workspaces.ts's interruptRunningProcesses); `drain` does that and then
 * waits for the listener to close, forcing the last connections (a
 * language server's event stream, a stuck client) after `waitMs`.
 */
export interface SandboxServer extends Server {
  startDraining(): void;
  drain(waitMs?: number): Promise<void>;
}

const DRAIN_WAIT_MS = 10_000;

export function createSandboxServer(deps: SandboxServerDeps): SandboxServer {
  const maxFileBytes = deps.maxFileBytes ?? orgMaxFileBytes;
  let draining = false;
  const vault = deps.vault ?? new SecretVault();
  const orgFeatures = deps.orgFeatures ?? orgSandboxFeatures;
  const scriptsNetworkIsolation = deps.scriptsNetworkIsolation ?? null;
  const capabilities: SandboxCapabilities = {
    browser: deps.browser !== null && deps.browser !== undefined,
    charts: deps.charts !== null && deps.charts !== undefined,
    workspaces: deps.workspaces === true,
    services: deps.services !== null && deps.services !== undefined,
    scripts: deps.scripts ? (scriptsNetworkIsolation ? 'isolated' : 'network_only') : 'none',
    toolScripts: deps.toolScripts
      ? scriptsNetworkIsolation
        ? 'isolated'
        : 'network_only'
      : 'none',
    uidIsolation: deps.uidIsolation ?? 'unisolated',
    problems: deps.capabilityProblems ?? {},
  };
  const services = createServiceHandlers({
    manager: deps.services ?? null,
    enabledFor: async () => (await orgFeatures()).services,
  });
  const scripts = createScriptHandlers({
    runner: deps.scripts ?? null,
    toolRunner: deps.toolScripts ?? null,
    capability: capabilities.scripts,
    networkIsolation: scriptsNetworkIsolation,
    orgFeatures,
  });
  const crawls = createCrawlHandlers({
    crawler: deps.crawler ?? null,
    store: deps.crawlStore ?? null,
    enabledFor: async () => (await orgFeatures()).browser,
  });
  const previewManager = deps.previews ?? new PreviewManager();
  const workspaces = createWorkspaceHandlers({
    capable: capabilities.workspaces,
    enabledFor: async () => (await orgFeatures()).workspaces,
    // A running service's variables join every command's environment.
    ...(deps.services ? { serviceEnv: (target) => deps.services!.environmentFor(target) } : {}),
    lsp: deps.lsp,
    kernels: deps.kernels,
    previews: previewManager,
  });
  // Previews: a checkout's own server, under the workspaces switch (no
  // engine needed — it is a command that keeps running).
  const previews = createPreviewHandlers({
    manager: previewManager,
    capable: capabilities.workspaces,
    enabledFor: async () => (await orgFeatures()).workspaces,
    loadWorkspace: workspaces.loadReady,
    openEnv: workspaces.openEnv,
    ...(deps.services ? { serviceEnv: (target) => deps.services!.environmentFor(target) } : {}),
  });

  const fetchUrl = deps.fetchUrl ?? ((url, init) => guardedFetch(url, { signal: init.signal }));

  async function handleFetch(
    body: Record<string, unknown>,
    response: ServerResponse
  ): Promise<void> {
    const target = targetOf(body);
    if (!target) return sendError(response, 400, 'bad_request');
    const named = validateFilename(str(body.filename));
    if (!named.ok) return sendError(response, 400, 'bad_filename');
    const batchId = batchIdOf(body.batchId);

    // The structural refusals (scheme, localhost, a private literal) are
    // answered before the quota is touched; the resolution and the pinned
    // connect — for this URL and for every redirect — happen inside
    // fetchUrl, which throws the same BlockedUrlError.
    let url: URL;
    try {
      url = assertSafeHttpsUrl(str(body.url));
    } catch (error) {
      if (error instanceof BlockedUrlError) {
        return sendError(response, 400, 'blocked_url', error.message);
      }
      return sendError(response, 400, 'bad_request');
    }

    const headroom = await quotaHeadroom(target, batchId);
    if (!headroom.ok) {
      return sendError(
        response,
        429,
        'quota_exceeded',
        'Too many files staged — delete some first.'
      );
    }
    if (headroom.remaining <= 0) {
      return sendError(response, 413, 'quota_exceeded', 'The scratch space quota is full.');
    }
    const cap = batchId
      ? Math.min(DEFAULT_BATCH_MAX_FILE_BYTES, headroom.remaining)
      : Math.min(await maxFileBytes(), DEFAULT_MAX_FILE_BYTES, headroom.remaining);

    let upstream: Response;
    try {
      upstream = await fetchUrl(url.href, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    } catch (error) {
      if (error instanceof BlockedUrlError) {
        return sendError(response, 400, 'blocked_url', error.message);
      }
      return sendError(
        response,
        502,
        'fetch_failed',
        error instanceof Error ? error.message : 'Could not reach that URL.'
      );
    }
    if (!upstream.ok) {
      return sendError(response, 502, 'fetch_failed', `The URL answered HTTP ${upstream.status}.`);
    }
    const declared = Number(upstream.headers.get('content-length') ?? '');
    if (Number.isFinite(declared) && declared > cap) {
      return sendError(response, 413, 'too_large', `The file exceeds the ${cap}-byte limit.`);
    }
    if (!upstream.body) {
      return sendError(response, 502, 'fetch_failed', 'The URL returned no content.');
    }

    const storageKey = disk.newStorageKey(target.subject);
    // Response.body is a WHATWG web ReadableStream; Readable.fromWeb bridges
    // it to a Node Readable, which writeStream's AsyncIterable<Uint8Array>
    // parameter is built for.
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    const bodyStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
    const written = await disk.writeStream(storageKey, bodyStream, cap);
    if (!written.ok) {
      return sendError(response, 413, 'too_large', `The file exceeds the ${cap}-byte limit.`);
    }

    const contentType = str(body.contentType) || upstream.headers.get('content-type') || null;
    const summary = await store.insertFile({
      ...target,
      filename: named.filename,
      contentType,
      sizeBytes: written.sizeBytes,
      storageKey,
      source: `fetch:${url.hostname}`,
      batchId,
      expiresAt: expiryFromNow(batchId),
    });
    sendJson(response, 200, summaryWire(summary));
  }

  async function handleWrite(
    request: IncomingMessage,
    url: URL,
    response: ServerResponse
  ): Promise<void> {
    const subject = url.searchParams.get('subject') ?? '';
    const scope = scopeOf(url.searchParams.get('scope'));
    const named = validateFilename(url.searchParams.get('filename') ?? '');
    if (!subject || scope === null || !named.ok) {
      return sendError(response, 400, 'bad_request');
    }
    const target = scope ? { subject, scope } : { subject };
    const rawSource = url.searchParams.get('source') ?? '';
    const source = SOURCE_PATTERN.test(rawSource) ? rawSource : 'write';
    const batchId = batchIdOf(url.searchParams.get('batchId'));

    const headroom = await quotaHeadroom(target, batchId);
    if (!headroom.ok) {
      return sendError(
        response,
        429,
        'quota_exceeded',
        'Too many files staged — delete some first.'
      );
    }
    if (headroom.remaining <= 0) {
      return sendError(response, 413, 'quota_exceeded', 'The scratch space quota is full.');
    }
    const cap = batchId
      ? Math.min(DEFAULT_BATCH_MAX_FILE_BYTES, headroom.remaining)
      : Math.min(await maxFileBytes(), DEFAULT_MAX_FILE_BYTES, headroom.remaining);

    const storageKey = disk.newStorageKey(subject);
    const written = await disk.writeStream(storageKey, request, cap);
    if (!written.ok) {
      return sendError(response, 413, 'too_large', `The file exceeds the ${cap}-byte limit.`);
    }
    if (written.sizeBytes === 0) {
      await disk.deleteFile(storageKey);
      return sendError(response, 400, 'bad_request', 'The request body was empty.');
    }

    const summary = await store.insertFile({
      ...target,
      filename: named.filename,
      contentType: url.searchParams.get('contentType') || null,
      sizeBytes: written.sizeBytes,
      storageKey,
      source,
      batchId,
      expiresAt: expiryFromNow(batchId),
    });
    sendJson(response, 200, summaryWire(summary));
  }

  async function handleList(
    body: Record<string, unknown>,
    response: ServerResponse
  ): Promise<void> {
    const target = targetOf(body);
    if (!target) return sendError(response, 400, 'bad_request');
    const batchId = batchIdOf(body.batchId) ?? undefined;
    const files = await store.listFiles(target, batchId);
    sendJson(response, 200, { files: files.map(summaryWire) });
  }

  async function handleStat(
    body: Record<string, unknown>,
    response: ServerResponse
  ): Promise<void> {
    const target = targetOf(body);
    if (!target) return sendError(response, 400, 'bad_request');
    const fileId = str(body.fileId);
    if (!fileId) return sendError(response, 400, 'bad_request');
    const file = await store.getFile(target, fileId);
    if (!file) return sendError(response, 404, 'not_found');
    sendJson(response, 200, {
      id: file.id,
      filename: file.filename,
      contentType: file.contentType,
    });
  }

  async function handleRead(
    body: Record<string, unknown>,
    response: ServerResponse
  ): Promise<void> {
    const target = targetOf(body);
    if (!target) return sendError(response, 400, 'bad_request');
    const fileId = str(body.fileId);
    if (!fileId) return sendError(response, 400, 'bad_request');
    const file = await store.getFile(target, fileId);
    if (!file) return sendError(response, 404, 'not_found');
    const bytes = await disk.readFile(file.storageKey);
    if (!bytes) return sendError(response, 404, 'not_found');
    response.writeHead(200, {
      'content-type': file.contentType || 'application/octet-stream',
      'content-length': bytes.byteLength,
      'x-sandbox-filename': encodeURIComponent(file.filename),
    });
    response.end(bytes);
  }

  async function handleDelete(
    body: Record<string, unknown>,
    response: ServerResponse
  ): Promise<void> {
    const target = targetOf(body);
    if (!target) return sendError(response, 400, 'bad_request');
    const fileId = str(body.fileId);
    if (!fileId) return sendError(response, 400, 'bad_request');
    const file = await store.deleteFile(target, fileId);
    if (!file) return sendError(response, 404, 'not_found');
    await disk.deleteFile(file.storageKey);
    sendJson(response, 200, { deleted: true, id: file.id });
  }

  /**
   * Stage bytes this process is about to produce (a browser screenshot)
   * under the same quota, cap, and TTL as any fetched or written file. The
   * quota is checked BEFORE `produce` runs, so a full scratch space never
   * costs a screenshot nobody can keep. Answers the response itself on
   * refusal and returns null.
   */
  async function stageProduced(
    target: store.SandboxTarget,
    input: { filename: string; contentType: string | null },
    produce: () => Promise<{ bytes: Buffer; source: string }>,
    response: ServerResponse
  ): Promise<SandboxFileSummary | null> {
    const headroom = await quotaHeadroom(target, null);
    if (!headroom.ok) {
      sendError(response, 429, 'quota_exceeded', 'Too many files staged — delete some first.');
      return null;
    }
    if (headroom.remaining <= 0) {
      sendError(response, 413, 'quota_exceeded', 'The scratch space quota is full.');
      return null;
    }
    const cap = Math.min(await maxFileBytes(), DEFAULT_MAX_FILE_BYTES, headroom.remaining);
    const produced = await produce();
    if (produced.bytes.byteLength > cap) {
      sendError(response, 413, 'too_large', `The file exceeds the ${cap}-byte limit.`);
      return null;
    }
    const storageKey = disk.newStorageKey(target.subject);
    const written = await disk.writeStream(storageKey, Readable.from([produced.bytes]), cap);
    if (!written.ok) {
      sendError(response, 413, 'too_large', `The file exceeds the ${cap}-byte limit.`);
      return null;
    }
    return store.insertFile({
      ...target,
      filename: input.filename,
      contentType: input.contentType,
      sizeBytes: written.sizeBytes,
      storageKey,
      source: produced.source,
      batchId: null,
      expiresAt: expiryFromNow(null),
    });
  }

  /**
   * The browser verbs: one JSON POST each, the caller's (tenantId, subject)
   * naming the session exactly as it names their staged files. Every verb
   * answers the page's new state; screenshot additionally stages a PNG,
   * and run answers how far a list of steps got plus the page it ended on.
   */
  async function handleBrowser(
    op: string,
    body: Record<string, unknown>,
    response: ServerResponse
  ): Promise<void> {
    const browser = deps.browser;
    if (op === 'status') {
      return sendJson(response, 200, {
        enabled: browser !== null && browser !== undefined,
        sessions: browser ? browser.sessionCount() : 0,
      });
    }
    if (!browser) {
      return sendError(
        response,
        503,
        'browser_unavailable',
        'The sandbox browser is not available on this deployment.'
      );
    }
    const target = targetOf(body);
    if (!target) return sendError(response, 400, 'bad_request');
    if (!(await orgFeatures()).browser) {
      return sendError(
        response,
        503,
        'browser_unavailable',
        'The sandbox browser is not enabled for this organization (admin → Settings → Sandbox).'
      );
    }
    const maxChars = snapshotCharsOf(body.maxChars);
    try {
      switch (op) {
        case 'navigate':
          return sendJson(
            response,
            200,
            pageWire(await browser.navigate(target, str(body.url), maxChars))
          );
        case 'snapshot':
          return sendJson(response, 200, pageWire(await browser.snapshot(target, maxChars)));
        case 'click':
          return sendJson(response, 200, pageWire(await browser.click(target, body.ref, maxChars)));
        case 'type':
          return sendJson(
            response,
            200,
            pageWire(
              await browser.type(
                target,
                body.ref,
                body.text,
                body.submit === true,
                maxChars,
                body.secret
              )
            )
          );
        case 'select':
          return sendJson(
            response,
            200,
            pageWire(await browser.select(target, body.ref, body.values, maxChars))
          );
        case 'press':
          return sendJson(response, 200, pageWire(await browser.press(target, body.key, maxChars)));
        case 'scroll':
          return sendJson(
            response,
            200,
            pageWire(
              await browser.scroll(
                target,
                { ref: body.ref, direction: body.direction, amount: body.amount },
                maxChars
              )
            )
          );
        case 'back':
          return sendJson(response, 200, pageWire(await browser.back(target, maxChars)));
        case 'run': {
          const outcome = await browser.run(target, body.steps, maxChars);
          return sendJson(response, 200, {
            completed: outcome.completed,
            page: outcome.page ? pageWire(outcome.page) : null,
            failed: outcome.failed,
          });
        }
        case 'close':
          return sendJson(response, 200, { closed: await browser.close(target) });
        case 'screenshot': {
          const named = validateFilename(str(body.filename) || `screenshot-${Date.now()}.png`);
          if (!named.ok) return sendError(response, 400, 'bad_filename');
          let shot: { bytes: Buffer; url: string; title: string } | null = null;
          const staged = await stageProduced(
            target,
            { filename: named.filename, contentType: 'image/png' },
            async () => {
              shot = await browser.screenshot(target, body.fullPage === true);
              let host = 'page';
              try {
                host = new URL(shot.url).hostname || host;
              } catch {
                // about:blank and friends have no host worth naming.
              }
              return { bytes: shot.bytes, source: `browser:${host}` };
            },
            response
          );
          if (!staged || !shot) return;
          const taken: { url: string; title: string } = shot;
          return sendJson(response, 200, {
            file: summaryWire(staged),
            url: taken.url,
            title: taken.title,
          });
        }
        default:
          return sendError(response, 404, 'unknown_operation');
      }
    } catch (error) {
      if (error instanceof BrowserOpError) {
        return sendError(response, BROWSER_ERROR_STATUS[error.type], error.type, error.message);
      }
      throw error;
    }
  }

  /**
   * Charts: Mermaid text rendered in this worker's own Chromium
   * (charts.ts). `render` answers the bytes themselves — the chat's
   * chat_write_chart attaches them to the chat directly — and `stage`
   * keeps them as a scratch-space file for sandbox_render_chart, under the
   * same quota, cap and TTL as any other staged file. Both take the
   * caller's (tenantId, subject) so a render is always somebody's.
   */
  async function handleCharts(
    op: string,
    body: Record<string, unknown>,
    response: ServerResponse
  ): Promise<void> {
    const charts = deps.charts ?? null;
    if (!charts) {
      return sendError(
        response,
        503,
        'charts_unavailable',
        `Charts are not available on this deployment${capabilities.problems.charts ? `: ${capabilities.problems.charts}` : ''}.`
      );
    }
    const target = targetOf(body);
    if (!target) return sendError(response, 400, 'bad_request');
    if (!(await orgFeatures()).charts) {
      return sendError(
        response,
        503,
        'charts_unavailable',
        'Charts are not enabled for this organization (admin → Settings → Sandbox).'
      );
    }
    const parsed = parseChartRequest(body);
    if (!parsed.ok) return sendError(response, 400, parsed.type, parsed.message);
    try {
      switch (op) {
        case 'render': {
          const rendered = await charts.render(parsed.request);
          response.writeHead(200, {
            'content-type': rendered.mediaType,
            'content-length': rendered.bytes.byteLength,
            'x-chart-width': String(rendered.width),
            'x-chart-height': String(rendered.height),
            'x-chart-diagram': encodeURIComponent(rendered.diagramType),
          });
          response.end(rendered.bytes);
          return;
        }
        case 'stage': {
          const named = validateFilename(chartFilename(body.filename, parsed.request.format));
          if (!named.ok) return sendError(response, 400, 'bad_filename');
          let size: { width: number; height: number; diagramType: string } | null = null;
          const staged = await stageProduced(
            target,
            { filename: named.filename, contentType: chartMediaType(parsed.request.format) },
            async () => {
              const rendered = await charts.render(parsed.request);
              size = {
                width: rendered.width,
                height: rendered.height,
                diagramType: rendered.diagramType,
              };
              return { bytes: rendered.bytes, source: `chart:${rendered.diagramType}` };
            },
            response
          );
          if (!staged || !size) return;
          const measured: { width: number; height: number; diagramType: string } = size;
          return sendJson(response, 200, {
            file: summaryWire(staged),
            ...measured,
          });
        }
        default:
          return sendError(response, 404, 'unknown_operation');
      }
    } catch (error) {
      if (error instanceof ChartRenderError) {
        return sendError(response, CHART_ERROR_STATUS[error.type], error.type, error.message);
      }
      throw error;
    }
  }

  /**
   * Browser secrets: sealed here, under a passphrase this process sees
   * only for the length of the request; the derived key is held by the
   * vault until its window closes (on the shared disk, sealed, when the
   * deployment has a key for that — secret-key-store.ts). Every operation is scoped to the
   * caller's own (tenantId, subject), and no response ever carries a
   * value — the one exception is the generated passphrase, returned from
   * `create` exactly once, when the caller asked this worker to make one.
   */
  async function handleSecrets(
    op: string,
    body: Record<string, unknown>,
    response: ServerResponse
  ): Promise<void> {
    const target = targetOf(body);
    if (!target) return sendError(response, 400, 'bad_request');
    switch (op) {
      case 'create': {
        const name = validateSecretName(body.name);
        if (!name.ok) return sendError(response, 400, 'bad_request', name.message);
        const fields = validateSecretFields(body.fields);
        if (!fields.ok) return sendError(response, 400, 'bad_request', fields.message);
        const hosts = validateSecretHosts(body.hosts);
        if (!hosts.ok) return sendError(response, 400, 'bad_request', hosts.message);
        let passphrase: string;
        let generated = false;
        if (body.passphrase === undefined || body.passphrase === null || body.passphrase === '') {
          passphrase = generatePassphrase();
          generated = true;
        } else {
          const given = validatePassphrase(body.passphrase);
          if (!given.ok) return sendError(response, 400, 'bad_request', given.message);
          passphrase = given.passphrase;
        }
        if ((await secretsStore.countSecrets(target)) >= SECRET_MAX_PER_SUBJECT) {
          return sendError(
            response,
            429,
            'secret_limit',
            `At most ${SECRET_MAX_PER_SUBJECT} secrets — revoke one first.`
          );
        }
        if (await secretsStore.getSecretByName(target, name.name)) {
          return sendError(
            response,
            409,
            'secret_exists',
            `A secret named "${name.name}" already exists — revoke it first.`
          );
        }
        const sealed = sealSecretFields(fields.fields, passphrase);
        const stored = await secretsStore.insertSecret({
          ...target,
          name: name.name,
          fields: Object.keys(fields.fields),
          hosts: hosts.hosts,
          sealed,
          expiresAt: new Date(Date.now() + secretTtlMs(body.ttlMs)),
        });
        const until = Date.now() + unlockWindowMs(body.unlockMs);
        await vault.unlock(target, stored.id, sealed, passphrase, until);
        return sendJson(response, 200, {
          secret: secretWire(await secretSummary(stored, vault)),
          passphrase: generated ? passphrase : null,
        });
      }
      case 'list': {
        const rows = await secretsStore.listSecrets(target);
        return sendJson(response, 200, {
          secrets: await Promise.all(
            rows.map(async (row) => secretWire(await secretSummary(row, vault)))
          ),
        });
      }
      case 'unlock': {
        const id = str(body.id);
        const secret = id ? await secretsStore.getSecret(target, id) : undefined;
        if (!secret) return sendError(response, 404, 'not_found');
        const given = validatePassphrase(body.passphrase);
        if (!given.ok) return sendError(response, 400, 'bad_request', given.message);
        const until = Date.now() + unlockWindowMs(body.unlockMs);
        if (!(await vault.unlock(target, secret.id, secret.sealed, given.passphrase, until))) {
          return sendError(
            response,
            403,
            'bad_passphrase',
            'That passphrase does not open this secret.'
          );
        }
        return sendJson(response, 200, {
          secret: secretWire(await secretSummary(secret, vault)),
        });
      }
      case 'lock': {
        const id = str(body.id);
        const secret = id ? await secretsStore.getSecret(target, id) : undefined;
        if (!secret) return sendError(response, 404, 'not_found');
        await vault.lock(secret.id);
        return sendJson(response, 200, {
          secret: secretWire(await secretSummary(secret, vault)),
        });
      }
      case 'revoke': {
        const id = str(body.id);
        const deleted = id ? await secretsStore.deleteSecret(target, id) : undefined;
        if (!deleted) return sendError(response, 404, 'not_found');
        await vault.lock(deleted.id);
        return sendJson(response, 200, { revoked: true, id: deleted.id, name: deleted.name });
      }
      default:
        return sendError(response, 404, 'unknown_operation');
    }
  }

  const jsonHandlers: Record<
    string,
    (body: Record<string, unknown>, response: ServerResponse) => Promise<void>
  > = {
    fetch: handleFetch,
    list: handleList,
    stat: handleStat,
    read: handleRead,
    delete: handleDelete,
  };

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://sandbox.internal');

    // Stopping: nothing new starts here, the health check included, so a
    // balancer stops routing and a client's retry lands on a replica or
    // on this worker once it is back.
    if (draining) {
      response.setHeader('connection', 'close');
      return sendError(
        response,
        503,
        'shutting_down',
        'The sandbox worker is stopping; try again in a moment.'
      );
    }
    if (request.method === 'GET' && url.pathname === '/health') {
      // What this worker can do, for the web app's feature resolution
      // (@renkei/sandbox-client sandboxFeatures) and an operator's curl.
      return sendJson(response, 200, { ok: true, capabilities });
    }
    if (!authorized(request, deps.apiKeys)) {
      return sendError(response, 401, 'unauthorized');
    }
    // A request relayed to a preview's server is whatever the browser
    // sent — any method, the body as it is — so it is routed before the
    // JSON verbs' POST-only rule.
    if (
      url.pathname.startsWith('/v1/previews/proxy/') ||
      url.pathname.startsWith('/v1/previews/port/') ||
      url.pathname.startsWith('/v1/previews/public/')
    ) {
      return withRequestScope('previews/proxy', str(request.headers['x-sandbox-subject']), () =>
        previews.handleProxy(request, response, url)
      );
    }
    if (request.method !== 'POST') {
      return sendError(response, 405, 'method_not_allowed');
    }

    // What this sandbox holds, out as one compressed stream and back in:
    // the orchestrator's, when it evicts the sandbox and when it makes the
    // scope a new one (archive.ts).
    if (url.pathname === '/v1/archive' || url.pathname === '/v1/restore') {
      if (!deps.orchestrated) return sendError(response, 404, 'unknown_operation');
      const roots = deps.archiveRoots?.() ?? [disk.getDataRoot(), getWorkspacesRoot()];
      if (url.pathname === '/v1/restore') {
        try {
          await readArchive(roots, request);
        } catch (error) {
          // Only an Error's own message is said back; anything else thrown
          // is not ours to describe to the caller.
          const message =
            error instanceof Error ? error.message : 'the archive could not be unpacked';
          logger.error(
            'an archive could not be unpacked into this sandbox: {error}; the sandbox holds none of the work it was to bring back',
            { component: 'worker-sandbox/archive', error: message }
          );
          return sendError(response, 500, 'restore_failed', message);
        }
        logger.info('an archive was unpacked into this sandbox', {
          component: 'worker-sandbox/archive',
        });
        return sendJson(response, 200, { ok: true });
      }
      request.resume();
      response.writeHead(200, { 'content-type': ARCHIVE_CONTENT_TYPE });
      try {
        await writeArchive(roots, response);
      } catch (error) {
        // The headers are gone; a stream cut short is how the receiver
        // learns this is not a whole archive.
        logger.error(
          'this sandbox could not be packed into an archive: {error}; the stream was cut short and nothing was archived',
          {
            component: 'worker-sandbox/archive',
            error: error instanceof Error ? error.message : String(error),
          }
        );
        response.destroy();
      }
      return;
    }

    // Write is the one endpoint whose body IS the file: metadata rides the
    // query string, matching the fileshare worker's /v1/write.
    if (url.pathname === '/v1/write') {
      return withRequestScope('write', url.searchParams.get('subject') ?? '', () =>
        handleWrite(request, url, response)
      );
    }
    // A piece of a file of any size, written to the checkout's upload as it arrives.
    if (url.pathname === '/v1/workspaces/upload-part') {
      return withRequestScope('workspaces/upload-part', url.searchParams.get('subject') ?? '', () =>
        workspaces.handleUploadPart(request, url, response)
      );
    }
    // So is a file uploaded into a code workspace's checkout.
    if (url.pathname === '/v1/workspaces/upload') {
      const bytes = await readBody(request, UPLOAD_MAX_BYTES);
      if (bytes === null) {
        return sendError(
          response,
          413,
          'too_large',
          `A file is at most ${UPLOAD_MAX_BYTES} bytes.`
        );
      }
      return withRequestScope('workspaces/upload', url.searchParams.get('subject') ?? '', () =>
        workspaces.handleUpload(url, bytes, response)
      );
    }

    const op = url.pathname.startsWith('/v1/') ? url.pathname.slice('/v1/'.length) : '';
    const browserOp = op.startsWith('browser/') ? op.slice('browser/'.length) : null;
    const secretsOp = op.startsWith('secrets/') ? op.slice('secrets/'.length) : null;
    const workspacesOp = op.startsWith('workspaces/') ? op.slice('workspaces/'.length) : null;
    const envOp = op.startsWith('env/') ? op.slice('env/'.length) : null;
    const servicesOp = op.startsWith('services/') ? op.slice('services/'.length) : null;
    const previewsOp = op.startsWith('previews/') ? op.slice('previews/'.length) : null;
    const chartsOp = op.startsWith('charts/') ? op.slice('charts/'.length) : null;
    const scriptsOp = op.startsWith('scripts/') ? op.slice('scripts/'.length) : null;
    const crawlsOp = op.startsWith('crawls/') ? op.slice('crawls/'.length) : null;
    const prefixed =
      crawlsOp !== null ||
      browserOp !== null ||
      secretsOp !== null ||
      workspacesOp !== null ||
      envOp !== null ||
      servicesOp !== null ||
      previewsOp !== null ||
      chartsOp !== null ||
      scriptsOp !== null;
    const jsonHandler = prefixed ? null : jsonHandlers[op];
    if (!prefixed && !jsonHandler) {
      return sendError(response, 404, 'unknown_operation');
    }
    // An editor's message to a language server carries a whole file on
    // open and on every change, so that one verb takes a larger body.
    const raw = await readBody(
      request,
      workspacesOp === 'lsp/send'
        ? LSP_MESSAGE_MAX_BYTES
        : // A tool script started again carries what its checkpoints kept.
          scriptsOp === 'tools/run'
          ? MAX_JSON_BYTES + TOOL_SCRIPT_MAX_SAVED_BYTES
          : MAX_JSON_BYTES
    );
    if (raw === null) return sendError(response, 413, 'too_large');
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(raw.toString('utf8') || '{}');
    } catch {
      return sendError(response, 400, 'bad_request');
    }
    if (!isRecord(parsedBody)) return sendError(response, 400, 'bad_request');
    const body = parsedBody;
    const dispatch = async (): Promise<void> => {
      if (browserOp !== null) return handleBrowser(browserOp, body, response);
      if (secretsOp !== null) return handleSecrets(secretsOp, body, response);
      if (workspacesOp !== null) return workspaces.handleWorkspaces(workspacesOp, body, response);
      if (envOp !== null) return workspaces.handleEnv(envOp, body, response);
      if (servicesOp !== null) return services.handleServices(servicesOp, body, response);
      if (previewsOp !== null) return previews.handlePreviews(previewsOp, body, response);
      if (chartsOp !== null) return handleCharts(chartsOp, body, response);
      if (scriptsOp !== null) return scripts.handleScripts(scriptsOp, body, response);
      if (crawlsOp !== null) return crawls.handleCrawls(crawlsOp, body, response);
      await jsonHandler!(body, response);
    };
    // Noted before it is handled, struck when it has been answered: a death
    // nobody announced is then explained by what was still on the list.
    const answered = deps.inflight?.begin(op, str(body.subject), body);
    try {
      return await withRequestScope(op, str(body.subject), dispatch);
    } finally {
      answered?.();
    }
  }

  const server: SandboxServer = Object.assign(
    createServer((request, response) => {
      void handle(request, response).catch((error: unknown) => {
        logger.error('a sandbox op threw before it answered; the caller got a 500: {error}', {
          component: 'worker-sandbox/server',
          error: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined,
        });
        if (!response.headersSent) {
          sendError(response, 500, 'internal');
        } else {
          response.end();
        }
      });
    }),
    {
      startDraining(): void {
        if (draining) return;
        draining = true;
        const interrupted = interruptRunningProcesses();
        logger.info('draining: {interrupted} running command(s) were interrupted and told so', {
          component: 'worker-sandbox/server',
          interrupted,
        });
        server.closeIdleConnections();
      },
      drain(waitMs = DRAIN_WAIT_MS): Promise<void> {
        server.startDraining();
        return new Promise<void>((resolve) => {
          // What is still open past the wait is not going to finish on
          // its own: a language server's event stream, a client that
          // never read its answer.
          const force = setTimeout(() => server.closeAllConnections(), waitMs);
          force.unref();
          server.close(() => {
            clearTimeout(force);
            resolve();
          });
        });
      },
    }
  );
  // An archive comes back as one request, taken in only as fast as tar
  // writes it to disk. Node ends a request not received whole within five
  // minutes with a 408, which would fail a large archive on every try and
  // leave its scope with no sandbox at all. The headers keep their own limit.
  if (deps.orchestrated) server.requestTimeout = RESTORE_REQUEST_TIMEOUT_MS;

  // The TTL sweep: expired rows lose their bytes, then their row. Errors on
  // one file never stop the batch — a locked/already-gone file is logged and
  // skipped so the sweep keeps making progress.
  const sweep = setInterval(() => {
    void (async () => {
      // Only a file on THIS instance's disk is this instance's to remove
      // (several instances sweep the same rows); one elsewhere waits for
      // its instance, until the grace after which the row alone goes.
      const expired = await store.listExpired(SWEEP_BATCH);
      for (const file of expired) {
        try {
          if (await disk.fileExists(file.storageKey)) {
            await disk.deleteFile(file.storageKey);
          } else if (!orphanedByNow(file.expiresAt)) {
            continue;
          }
          await store.deleteById(file.id);
        } catch (error) {
          logger.warn(
            'the sweep could not remove the expired file "{filename}"; it is tried again next pass: {error}',
            {
              component: 'worker-sandbox/sweep',
              id: file.id,
              filename: file.filename,
              error: error instanceof Error ? error.message : String(error),
            }
          );
        }
      }
      // Workspaces past their lifetime: the checkout, then the row.
      await workspaces.sweep(SWEEP_BATCH);
      // Services past theirs: the container, then the row; and any
      // container of ours that no row claims.
      if (deps.services) await deps.services.sweep(SWEEP_BATCH);
      // Previews nobody has asked for in a while: their process tree.
      await previewManager.sweep();
      // Secrets past their lifetime: the key first, then the row; and
      // held keys past their window, wherever they are kept.
      await vault.sweepExpired();
      const expiredSecrets = await secretsStore.listExpiredSecrets(SWEEP_BATCH);
      for (const secret of expiredSecrets) {
        try {
          await vault.lock(secret.id);
          await secretsStore.deleteSecretById(secret.id);
        } catch (error) {
          logger.warn(
            'the sweep could not remove an expired browser secret; it is tried again next pass: {error}',
            {
              component: 'worker-sandbox/sweep',
              id: secret.id,
              error: error instanceof Error ? error.message : String(error),
            }
          );
        }
      }
    })();
  }, SWEEP_INTERVAL_MS);
  sweep.unref();
  server.on('close', () => {
    clearInterval(sweep);
    if (!deps.vault) vault.close();
    // Language servers and previews are this process's children; none outlives it.
    void workspaces.lsp.closeAll();
    workspaces.kernels.closeAll();
    workspaces.watches.closeAll();
    void previewManager.stopAll();
  });

  return server;
}
