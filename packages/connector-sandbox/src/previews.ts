/**
 * why: a preview is a space's own server (a dev server, an API, a static
 * site) started in its checkout and reached from outside the sandbox
 * through the web app, so a person can open what a chat built in a
 * browser, and a webhook or a phone can reach it. This is the pure half;
 * processes, ports and the proxy itself are apps/worker-sandbox's
 * (src/previews.ts).
 *
 * invariant: ports are a system pool, never a preview's pick, handed out
 * lowest-free-first. A preview declares the ports it needs by name and is
 * told each one's number, so a space's dev script binds what it was given
 * rather than what it hard-codes. Each named port has a relay address of
 * its own and, when the preview is public, a share token of its own.
 *
 * invariant: a preview is working state. It lives on the worker that
 * started it, in memory and in its process table, for a while past its
 * last request, and no longer than the worker itself.
 */

import { SERVICE_NAME_PATTERN } from './services';

/** invariant: per space, up at once. */
export const PREVIEW_MAX_PER_SUBJECT = 3;
/** invariant: counted from its last request through the proxy, or from its start. */
export const PREVIEW_TTL_MS = 4 * 60 * 60_000;

export const PREVIEW_PORT_MIN = 10_000;
export const PREVIEW_PORT_MAX = 10_050;

export const PREVIEW_PORTS_MAX = 8;

export const PREVIEW_DEFAULT_PORT_NAME = 'app';
export const PREVIEW_PORT_NAME_PATTERN = /^[a-z][a-z0-9-]{0,15}$/;
/** invariant: a start that waited this long for the server to accept connections answers anyway. */
export const PREVIEW_START_WAIT_DEFAULT_MS = 60_000;
export const PREVIEW_START_WAIT_MAX_MS = 5 * 60_000;
/** invariant: lines of output the worker keeps, newest winning. */
export const PREVIEW_LOG_MAX_LINES = 2_000;
export const PREVIEW_LOGS_DEFAULT_LINES = 200;
export const PREVIEW_LOGS_MAX_CHARS = 40_000;
/** invariant: the wait for the server's headers, per proxied request. */
export const PREVIEW_PROXY_TIMEOUT_MS = 120_000;
/** security: the share token, base64url, is the whole secret of a public link. */
export const PREVIEW_TOKEN_BYTES = 32;
export const PREVIEW_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const PREVIEW_NAME_PATTERN = SERVICE_NAME_PATTERN;

export type PreviewStatus = 'starting' | 'running' | 'exited';

export interface PreviewPortBinding {
  name: string;
  port: number;
  /** invariant: the share token for this port; null unless the preview is public. */
  token: string | null;
  /** invariant: where the web app serves this port; the public address when it has a token. */
  url: string;
  /**
   * invariant: the path of that address when the preview keeps it
   * (`/t/<token>`): requests reach the server with it still on, for an app
   * whose own base path it is. Null when the server is asked from its root.
   */
  basePath: string | null;
}

export interface SandboxPreviewSummary {
  id: string;
  name: string;
  /** invariant: the checkout the command runs in. */
  workspaceId: string;
  command: string;
  /** invariant: the first one is primary: `PORT`, the `…/app/` address. */
  ports: PreviewPortBinding[];
  status: PreviewStatus;
  /** invariant: null until the process has exited. */
  exitCode: number | null;
  signal: string | null;
  startedAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
}

export function validatePreviewName(
  input: unknown
): { ok: true; name: string } | { ok: false; message: string } {
  const name = typeof input === 'string' ? input.trim() : '';
  if (!PREVIEW_NAME_PATTERN.test(name)) {
    return {
      ok: false,
      message:
        'A preview name is lower-case letters, digits and hyphens, starting with a letter (at most 32 characters) — web, api, docs.',
    };
  }
  return { ok: true, name };
}

export function validatePreviewPorts(
  input: unknown
): { ok: true; ports: string[] } | { ok: false; message: string } {
  if (input === undefined || input === null)
    return { ok: true, ports: [PREVIEW_DEFAULT_PORT_NAME] };
  if (!Array.isArray(input) || input.length === 0) {
    return { ok: false, message: 'ports is a list of port names — ["web", "api"].' };
  }
  if (input.length > PREVIEW_PORTS_MAX) {
    return { ok: false, message: `A preview holds at most ${PREVIEW_PORTS_MAX} ports.` };
  }
  const ports: string[] = [];
  for (const raw of input) {
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!PREVIEW_PORT_NAME_PATTERN.test(name)) {
      return {
        ok: false,
        message:
          'A port name is lower-case letters, digits and hyphens, starting with a letter (at most 16 characters).',
      };
    }
    if (ports.includes(name)) return { ok: false, message: `Port name ${name} is repeated.` };
    ports.push(name);
  }
  return { ok: true, ports };
}

export function validatePreviewPortName(
  input: unknown
): { ok: true; name: string } | { ok: false; message: string } {
  const name = typeof input === 'string' ? input.trim() : '';
  if (!PREVIEW_PORT_NAME_PATTERN.test(name)) {
    return { ok: false, message: 'Not a port name.' };
  }
  return { ok: true, name };
}

export function previewWaitMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return PREVIEW_START_WAIT_DEFAULT_MS;
  }
  return Math.min(PREVIEW_START_WAIT_MAX_MS, Math.max(1_000, Math.floor(value)));
}

export function previewLogLines(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return PREVIEW_LOGS_DEFAULT_LINES;
  }
  return Math.min(PREVIEW_LOG_MAX_LINES, Math.max(1, Math.floor(value)));
}

export function isPreviewToken(value: unknown): value is string {
  return typeof value === 'string' && PREVIEW_TOKEN_PATTERN.test(value);
}

export interface PreviewPortRange {
  min: number;
  max: number;
}

export const DEFAULT_PREVIEW_PORT_RANGE: PreviewPortRange = {
  min: PREVIEW_PORT_MIN,
  max: PREVIEW_PORT_MAX,
};

/**
 * why: the width is bounded because the pool is a system limit, not a
 * free range. A malformed value is a refusal with why, for the boot log,
 * rather than a silent default.
 */
export function parsePreviewPortRange(
  value: string | undefined,
  fallback: PreviewPortRange = DEFAULT_PREVIEW_PORT_RANGE
): { ok: true; range: PreviewPortRange } | { ok: false; message: string } {
  const text = (value ?? '').trim();
  if (!text) return { ok: true, range: fallback };
  const match = text.match(/^(\d{4,5})\s*[-–:]\s*(\d{4,5})$/);
  if (!match) {
    return {
      ok: false,
      message: `SANDBOX_PREVIEW_PORTS is two ports, low-high (10000-10050), not ${JSON.stringify(text)}.`,
    };
  }
  const min = Number(match[1]);
  const max = Number(match[2]);
  if (min < 1_024 || max > 65_535 || max < min) {
    return {
      ok: false,
      message: `SANDBOX_PREVIEW_PORTS must lie within 1024-65535, low first: ${text}.`,
    };
  }
  if (max - min + 1 > 1_000) {
    return { ok: false, message: `SANDBOX_PREVIEW_PORTS is at most 1000 ports wide: ${text}.` };
  }
  return { ok: true, range: { min, max } };
}

export function previewPortPool(range: PreviewPortRange = DEFAULT_PREVIEW_PORT_RANGE): number[] {
  const pool: number[] = [];
  for (let port = range.min; port <= range.max; port += 1) pool.push(port);
  return pool;
}

/** example: `envName('PORT', 'web-ui')` is `PORT_WEB_UI`. */
export function envName(prefix: string, name: string): string {
  return `${prefix}_${name.toUpperCase().replace(/-/g, '_')}`;
}

/**
 * why: `PORT` is the convention nearly every framework reads, `HOST` an
 * interface the proxy can reach, and the URLs are for a framework that
 * needs its origin. The base path variable is absent unless the preview
 * keeps its address's path, so a config that reads it changes nothing
 * anywhere else.
 *
 * invariant: these go over the space's own variables. `RENKEI_*` names are
 * the sandbox's own and cannot be set from a `.env`.
 */
export function previewEnvironment(
  ports: ReadonlyArray<{ name: string; port: number; url: string; basePath?: string | null }>
): Record<string, string> {
  const [primary] = ports;
  if (!primary) return {};
  const env: Record<string, string> = {
    PORT: String(primary.port),
    HOST: '0.0.0.0',
    HOSTNAME: '0.0.0.0',
    RENKEI_PREVIEW_PORT: String(primary.port),
    RENKEI_PREVIEW_URL: primary.url,
  };
  if (primary.basePath) env.RENKEI_PREVIEW_BASE_PATH = primary.basePath;
  for (const binding of ports) {
    env[envName('PORT', binding.name)] = String(binding.port);
    env[envName('RENKEI_PREVIEW_URL', binding.name)] = binding.url;
    if (binding.basePath) {
      env[envName('RENKEI_PREVIEW_BASE_PATH', binding.name)] = binding.basePath;
    }
  }
  return env;
}

/**
 * invariant: no trailing slash (`/t/<token>`), as an app's base path wants
 * it. Null for an address with no path of its own, or one that is not an
 * address.
 */
export function previewBasePath(url: string): string | null {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  const path = pathname.replace(/\/+$/, '');
  return path || null;
}

/**
 * invariant: `rest` is what followed the port's prefix in the address, its
 * leading slash included; null when nothing did, not even a slash.
 *
 * why: a server that keeps its base path gets the address's whole path as
 * the browser had it, so `/t/<token>` and `/t/<token>/` stay the two
 * addresses a framework tells apart.
 */
export function previewUpstreamPath(
  basePath: string | null,
  rest: string | null,
  search = ''
): string {
  if (!basePath) return `${rest ?? '/'}${search}`;
  return `${basePath}${rest ?? ''}${search}`;
}

/**
 * invariant: set by the worker on the answer of a preview that keeps its
 * base path, for the web app's relay: the server wrote its redirects with
 * the path already on. Never reaches the browser.
 */
export const PREVIEW_BASE_PATH_HEADER = 'x-renkei-preview-base-path';

export function previewEnvPrefix(name: string): string {
  return envName('PREVIEW', name);
}

/**
 * why: every command and every other preview is told about the previews
 * that are up, so a UI and an API on two previews find each other; on one
 * preview they are `PORT_<NAME>`s. The port is the loopback number, for a
 * dev server that proxies `/api` to a backend beside it; the URL is the
 * address a browser reaches it at, the share link when it has one.
 */
export function previewNeighbourEnvironment(
  previews: ReadonlyArray<{
    name: string;
    ports: ReadonlyArray<{ name: string; port: number; url: string }>;
  }>
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const preview of [...previews].sort((a, b) => a.name.localeCompare(b.name))) {
    const prefix = previewEnvPrefix(preview.name);
    const [primary] = preview.ports;
    if (!primary) continue;
    env[`${prefix}_PORT`] = String(primary.port);
    env[`${prefix}_URL`] = primary.url;
    for (const binding of preview.ports) {
      env[`${envName(prefix, binding.name)}_PORT`] = String(binding.port);
      env[`${envName(prefix, binding.name)}_URL`] = binding.url;
    }
  }
  return env;
}

/**
 * vendor: headers that belong to one connection, not to the message, and
 * so never cross a proxy (RFC 9110 §7.6.1).
 */
export const HOP_BY_HOP_HEADERS: ReadonlySet<string> = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

type HeaderValue = string | string[] | undefined;

/** why: `host` goes too: each hop sets it for itself. */
export function stripHopByHop(
  headers: Record<string, HeaderValue>
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    const key = name.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(key) || key === 'host') continue;
    out[key] = value;
  }
  return out;
}

/**
 * security: what the worker's own callers send it that the preview's
 * server must never see: the key that is this worker's whole boundary (as
 * a bearer, or in `x-sandbox-key` behind an ingress that takes
 * `authorization` for itself) and the subject it trusts beside it. The
 * server on the other side runs a repository's or a model's code.
 */
const WORKER_ONLY_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'x-sandbox-key',
  'x-sandbox-subject',
]);

export function upstreamRequestHeaders(
  headers: Record<string, HeaderValue>
): Record<string, string | string[]> {
  const out = stripHopByHop(headers);
  for (const name of WORKER_ONLY_HEADERS) delete out[name];
  return out;
}

/**
 * security: the web app's own session cookie must never reach a space's
 * server, which is running the space's own code: a repository that
 * captured it would hold the person's session.
 */
export function stripCookies(cookieHeader: string, names: readonly string[]): string {
  return cookieHeader
    .split(';')
    .map((pair) => pair.trim())
    .filter((pair) => {
      if (!pair) return false;
      const name = pair.slice(0, pair.indexOf('=') === -1 ? pair.length : pair.indexOf('=')).trim();
      return !names.includes(name);
    })
    .join('; ');
}

/**
 * why: a `location` that names a path on the server (`/login`) is put
 * under the proxy's own prefix, so a redirect lands back inside the
 * preview rather than on the web app's own routes. An absolute location
 * is left alone: a server that redirects to a full URL knows where it is
 * (RENKEI_PREVIEW_URL), or means to leave. So is the location of a
 * preview that keeps its base path: its server already wrote the path in.
 */
export function proxyResponseHeaders(
  headers: Record<string, HeaderValue>,
  prefix: string
): Record<string, string | string[]> {
  const out = stripHopByHop(headers);
  const keepsBasePath = out[PREVIEW_BASE_PATH_HEADER] !== undefined;
  delete out[PREVIEW_BASE_PATH_HEADER];
  const location = out.location;
  if (
    !keepsBasePath &&
    typeof location === 'string' &&
    location.startsWith('/') &&
    !location.startsWith('//')
  ) {
    out.location = `${prefix.replace(/\/$/, '')}${location}`;
  }
  return out;
}

export function previewProxyPath(input: {
  spaceId: string;
  chatId?: string | null;
  name: string;
  /** invariant: absent means the first port's `app/` address. */
  port?: string | null;
}): string {
  const chat = input.chatId ? `/chats/${input.chatId}` : '';
  const tail = input.port ? `ports/${input.port}` : 'app';
  return `/api/code/spaces/${input.spaceId}${chat}/previews/${input.name}/${tail}/`;
}

export function publicPreviewPath(token: string): string {
  return `/api/code/preview/${token}/`;
}
