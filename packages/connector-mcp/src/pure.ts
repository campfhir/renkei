/**
 * Pure helpers for remote MCP servers: names, URL policy, the shape of the
 * MCP authorization discovery documents, and how a server's tools become the
 * tools Renkei registers. No I/O, so the web app, the delegate and tests all
 * import it freely.
 */

import { isRecord } from '@renkei/guards';

/** The `provider_grants.provider` a server's per-person tokens are stored under. */
export const MCP_PROVIDER_PREFIX = 'mcp:';

export function mcpProvider(serverId: string): string {
  return `${MCP_PROVIDER_PREFIX}${serverId}`;
}

/** The server id inside a grant provider, or null when it is not an MCP one. */
export function serverIdOfProvider(provider: string): string | null {
  if (!provider.startsWith(MCP_PROVIDER_PREFIX)) return null;
  const id = provider.slice(MCP_PROVIDER_PREFIX.length);
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

/**
 * What an admin's sign-in FOR THE ORGANIZATION is recorded under while the
 * browser is away at the server (`pending_oidc_signin.provider`). It is not
 * a grant provider: the code is exchanged as `mcp:<id>`, and the tokens are
 * sealed on the server's row, not as anyone's grant.
 */
export const MCP_ORG_PENDING_PREFIX = 'mcp-org:';

export function mcpOrgPending(serverId: string): string {
  return `${MCP_ORG_PENDING_PREFIX}${serverId}`;
}

/** The server id inside a pending organization sign-in, or null when it is not one. */
export function serverIdOfOrgPending(provider: string): string | null {
  if (!provider.startsWith(MCP_ORG_PENDING_PREFIX)) return null;
  const id = provider.slice(MCP_ORG_PENDING_PREFIX.length);
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

/** The capability key an MCP server's tools are gated on. */
export function mcpCapabilityKey(slug: string): string {
  return `mcp-${slug}`;
}

export function slugOfCapabilityKey(key: string): string | null {
  return key.startsWith('mcp-') && key.length > 4 ? key.slice(4) : null;
}

export type McpTransport = 'streamable_http' | 'sse';
/**
 * Who a server's credential belongs to: `oauth`, each person signs in at
 * the server and it knows them; `org`, one credential the organization
 * holds, the same for everybody; `none`, an open server.
 */
export type McpAuthMode = 'oauth' | 'org' | 'none';
/**
 * What the organization's credential is: a `bearer` token, an API key sent
 * in a header the admin names (`header`), tokens from an OAuth sign-in an
 * admin completed for everybody (`oauth`), or tokens the server's
 * authorization server gives Renkei itself for its client ID and secret,
 * with nobody signing in (`client`, the client-credentials grant).
 */
export type McpOrgAuthKind = 'bearer' | 'header' | 'oauth' | 'client';

export const MCP_TRANSPORTS: readonly McpTransport[] = ['streamable_http', 'sse'];
export const MCP_AUTH_MODES: readonly McpAuthMode[] = ['oauth', 'org', 'none'];
export const MCP_ORG_AUTH_KINDS: readonly McpOrgAuthKind[] = [
  'bearer',
  'header',
  'oauth',
  'client',
];

export const MAX_SLUG_LENGTH = 32;

/**
 * Trim underscores from both ends by scanning, not by regex: a pattern like
 * `/_+$/` backtracks quadratically on a long run of underscores in the
 * middle of a name, and the name is typed by a person.
 */
function trimUnderscores(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === 95) start += 1;
  while (end > start && value.charCodeAt(end - 1) === 95) end -= 1;
  return value.slice(start, end);
}

/** A tool-name-safe slug from a display name: lowercase letters, digits, underscore. */
export function slugify(name: string): string {
  const joined = name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  return trimUnderscores(trimUnderscores(joined).slice(0, MAX_SLUG_LENGTH));
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z][a-z0-9_]{0,31}$/.test(slug) && !slug.includes('__');
}

const TOOL_NAME_LIMIT = 64;
const SEPARATOR = '__';

/** `<slug>__<tool>`, squeezed into the 64 characters model providers allow. */
export function namespacedToolName(slug: string, toolName: string): string {
  const safe = toolName.replace(/[^a-zA-Z0-9_-]/g, '_');
  const room = TOOL_NAME_LIMIT - slug.length - SEPARATOR.length;
  return `${slug}${SEPARATOR}${safe.slice(0, Math.max(room, 1))}`;
}

/** Splits a registered name back into its slug and the (sanitised) tool part. */
export function splitNamespacedToolName(name: string): { slug: string; tool: string } | null {
  const at = name.indexOf(SEPARATOR);
  if (at <= 0 || at + SEPARATOR.length >= name.length) return null;
  return { slug: name.slice(0, at), tool: name.slice(at + SEPARATOR.length) };
}

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

export type UrlCheck = { ok: true; url: string } | { ok: false; reason: string };

/**
 * The endpoint an admin typed, normalised. https only, except a loopback
 * address (a server run beside Renkei in development). No embedded
 * credentials: a secret in a URL ends up in logs and in every tool list.
 */
export function checkServerUrl(input: string): UrlCheck {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    return { ok: false, reason: 'That is not a valid URL.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'The URL must not contain a username or password.' };
  }
  if (parsed.hash) parsed.hash = '';
  if (
    parsed.protocol !== 'https:' &&
    !(parsed.protocol === 'http:' && isLoopback(parsed.hostname))
  ) {
    return { ok: false, reason: 'The URL must use https.' };
  }
  return { ok: true, url: parsed.toString() };
}

// ── the organization's credential ──────────────────────────────────────────

/**
 * Headers an API key may not travel in: the ones that say where a request
 * goes or how it is framed, and `cookie`. `authorization` is allowed: some
 * servers want a key there under a scheme of their own.
 */
const UNUSABLE_KEY_HEADERS = new Set([
  'host',
  'cookie',
  'content-length',
  'content-type',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'accept',
  'mcp-session-id',
  'mcp-protocol-version',
]);

/** A header name an API key can be sent in: an HTTP token, not one the request needs itself. */
export function isUsableKeyHeader(name: string): boolean {
  return (
    /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/.test(name) &&
    !UNUSABLE_KEY_HEADERS.has(name.toLowerCase()) &&
    !name.toLowerCase().startsWith('proxy-')
  );
}

/** A token or key as it can go into a header: one line of visible ASCII. */
export function isUsableSecret(value: string): boolean {
  return /^[\x21-\x7e][\x20-\x7e]{0,4095}$/.test(value);
}

/** The tokens of an organization's OAuth sign-in, as they are sealed on the server's row. */
export interface McpOrgTokens {
  accessToken: string;
  refreshToken: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
}

export function serializeOrgTokens(tokens: McpOrgTokens): string {
  return JSON.stringify({
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: tokens.expiresAt,
  });
}

/** The opened credential of an `oauth` organization sign-in; null when it is not one. */
export function parseOrgTokens(opened: string): McpOrgTokens | null {
  let value: unknown;
  try {
    value = JSON.parse(opened);
  } catch {
    return null;
  }
  if (!isRecord(value) || typeof value.accessToken !== 'string' || !value.accessToken) return null;
  return {
    accessToken: value.accessToken,
    refreshToken: typeof value.refreshToken === 'string' ? value.refreshToken : '',
    expiresAt: typeof value.expiresAt === 'number' ? value.expiresAt : 0,
  };
}

/** What readiness is read from: how a server is reached, and what is in place for it. */
export interface McpReadiness {
  authMode: McpAuthMode;
  orgAuthKind: McpOrgAuthKind | null;
  /** A token or key typed in, or the tokens of a sign-in. */
  hasOrgCredential: boolean;
  clientId: string | null;
  hasClientSecret: boolean;
  /** The authorization server's endpoints, once a check found them. */
  oauth: unknown;
}

/**
 * Whether anybody can use the server as it is set up: an open one always,
 * one on the organization's credential once that credential is in place.
 * For a token, a key or an admin's sign-in that means it is stored. For
 * client credentials nothing is stored ahead of time (the token is asked
 * for when first needed), so it means the client ID, its secret and the
 * token endpoint a check found are all there. A server each person signs
 * in to is ready for whoever has signed in.
 */
export function readyWithoutSignIn(server: McpReadiness): boolean {
  if (server.authMode === 'none') return true;
  if (server.authMode !== 'org') return false;
  if (server.orgAuthKind === 'client') {
    return Boolean(server.clientId) && server.hasClientSecret && Boolean(server.oauth);
  }
  return server.hasOrgCredential;
}

/**
 * Whether a person has taken a server up, so its tools are theirs to use:
 * signed in, where the server signs each person in; added it to their
 * connectors, where it needs no sign-in of theirs and is ready as set up.
 * `connected` holds the ids of the servers the person holds a grant on,
 * `added` the capability keys they added.
 */
export function takenUp(
  server: McpReadiness & { id: string; slug: string },
  connected: ReadonlySet<string>,
  added: ReadonlySet<string>
): boolean {
  if (server.authMode === 'oauth') return connected.has(server.id);
  return readyWithoutSignIn(server) && added.has(mcpCapabilityKey(server.slug));
}

// ── a server's picture ─────────────────────────────────────────────────────

/** The most an uploaded picture may weigh. An icon is drawn at 16 to 24 pixels. */
export const MAX_ICON_BYTES = 256 * 1024;

export const ICON_TYPES = [
  'image/png',
  'image/svg+xml',
  'image/webp',
  'image/jpeg',
  'image/gif',
  'image/x-icon',
  'image/avif',
] as const;
export type McpIconType = (typeof ICON_TYPES)[number];

function startsWith(bytes: Uint8Array, signature: readonly number[], at = 0): boolean {
  return signature.every((byte, index) => bytes[at + index] === byte);
}

function ascii(bytes: Uint8Array, from: number, length: number): string {
  let text = '';
  for (let index = from; index < Math.min(bytes.length, from + length); index += 1) {
    text += String.fromCharCode(bytes[index]);
  }
  return text;
}

/**
 * Whether a text opens as an SVG: an optional byte order mark, then any
 * declaration, comments and doctype, then the root element. Read one piece
 * at a time from the front, so no input makes it look twice at a character.
 */
function startsWithSvgRoot(text: string): boolean {
  let rest = text.startsWith('\xef\xbb\xbf') ? text.slice(3) : text;
  for (;;) {
    rest = rest.trimStart();
    const lower = rest.slice(0, 9).toLowerCase();
    let close: string;
    if (lower.startsWith('<!--')) close = '-->';
    else if (lower.startsWith('<?xml')) close = '?>';
    else if (lower.startsWith('<!doctype')) close = '>';
    else return /^<svg[\s>]/i.test(rest);
    const end = rest.indexOf(close);
    if (end < 0) return false;
    rest = rest.slice(end + close.length);
  }
}

/**
 * What an uploaded picture is, by its own bytes: the name and the type a
 * browser sent with it are whatever the person's machine guessed. Null for
 * anything that is not one of the pictures an icon may be.
 */
export function iconTypeOf(bytes: Uint8Array): McpIconType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp';
  if (ascii(bytes, 4, 4) === 'ftyp' && /^avi[fs]$/.test(ascii(bytes, 8, 4))) return 'image/avif';
  if (startsWith(bytes, [0x00, 0x00, 0x01, 0x00])) return 'image/x-icon';
  if (startsWithSvgRoot(ascii(bytes, 0, 2048))) return 'image/svg+xml';
  return null;
}

export type IconUrlCheck = { ok: true; url: string | null } | { ok: false; reason: string };

/**
 * The address of a picture kept somewhere else, normalised; empty is "none".
 * https only: the page that shows it is https, and a browser will not load
 * a plain http picture into it.
 */
export function checkIconUrl(input: string): IconUrlCheck {
  const text = input.trim();
  if (!text) return { ok: true, url: null };
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return { ok: false, reason: 'The icon address is not a valid URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'The icon address must use https.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'The icon address must not contain a username or password.' };
  }
  const url = parsed.toString();
  if (url.length > 1024) return { ok: false, reason: 'The icon address is too long.' };
  return { ok: true, url };
}

/**
 * Where the app serves a server's picture, by the server's slug, so
 * anything that knows only the capability key (`mcp-<slug>`) can draw it.
 * The plain path is the reference picture where there is one (the uploaded
 * one otherwise); `uploaded` asks for the uploaded one alone, for when the
 * reference did not load.
 */
export function mcpIconPath(slug: string, which: 'preferred' | 'uploaded' = 'preferred'): string {
  const path = `/api/mcp-servers/icon/${encodeURIComponent(slug)}`;
  return which === 'uploaded' ? `${path}?uploaded=1` : path;
}

/** The pictures to try for a capability key, in order; empty when it is not an MCP server's. */
export function mcpIconSources(capabilityKey: string): string[] {
  const slug = slugOfCapabilityKey(capabilityKey);
  return slug ? [mcpIconPath(slug), mcpIconPath(slug, 'uploaded')] : [];
}

/** Whether a URL belongs to the same origin as the server — where its token may go. */
export function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

// ── authorization discovery (RFC 9728 / RFC 8414 / RFC 7591) ───────────────

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** The `resource_metadata` URL a 401's WWW-Authenticate header points at. */
export function resourceMetadataFromChallenge(header: string | null): string | null {
  if (!header) return null;
  const match =
    /resource_metadata="([^"]+)"/i.exec(header) ?? /resource_metadata=([^\s,]+)/i.exec(header);
  return match ? match[1] : null;
}

/** Where protected-resource metadata lives when the server did not say (RFC 9728 §3). */
export function protectedResourceMetadataUrls(serverUrl: string): string[] {
  const url = new URL(serverUrl);
  const path = url.pathname.replace(/\/+$/, '');
  const urls = [];
  if (path) urls.push(`${url.origin}/.well-known/oauth-protected-resource${path}`);
  urls.push(`${url.origin}/.well-known/oauth-protected-resource`);
  return urls;
}

/** Authorization-server metadata locations, in the order the MCP spec tries them. */
export function authServerMetadataUrls(issuer: string): string[] {
  const url = new URL(issuer);
  const path = url.pathname.replace(/\/+$/, '');
  if (!path) {
    return [
      `${url.origin}/.well-known/oauth-authorization-server`,
      `${url.origin}/.well-known/openid-configuration`,
    ];
  }
  return [
    `${url.origin}/.well-known/oauth-authorization-server${path}`,
    `${url.origin}/.well-known/openid-configuration${path}`,
    `${url.origin}${path}/.well-known/openid-configuration`,
  ];
}

export function authorizationServersOf(metadata: unknown): string[] {
  return isRecord(metadata) ? strings(metadata.authorization_servers) : [];
}

/** What discovery learned about a server's authorization server. */
export interface McpOAuthMetadata {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string | null;
  revocationEndpoint: string | null;
  scopesSupported: string[];
  /** `client_secret_basic` or `client_secret_post` etc.; drives how the delegate authenticates. */
  tokenAuthMethods: string[];
  pkceMethods: string[];
}

export function parseAuthServerMetadata(
  value: unknown,
  fallbackIssuer: string
): McpOAuthMetadata | null {
  if (!isRecord(value)) return null;
  const authorizationEndpoint =
    typeof value.authorization_endpoint === 'string' ? value.authorization_endpoint : '';
  const tokenEndpoint = typeof value.token_endpoint === 'string' ? value.token_endpoint : '';
  if (!authorizationEndpoint || !tokenEndpoint) return null;
  return {
    issuer: typeof value.issuer === 'string' ? value.issuer : fallbackIssuer,
    authorizationEndpoint,
    tokenEndpoint,
    registrationEndpoint:
      typeof value.registration_endpoint === 'string' ? value.registration_endpoint : null,
    revocationEndpoint:
      typeof value.revocation_endpoint === 'string' ? value.revocation_endpoint : null,
    scopesSupported: strings(value.scopes_supported),
    tokenAuthMethods: strings(value.token_endpoint_auth_methods_supported),
    pkceMethods: strings(value.code_challenge_methods_supported),
  };
}

/** Parses the stored `mcp_servers.oauth` column; null when it is not metadata. */
export function readStoredOAuth(value: unknown): McpOAuthMetadata | null {
  if (!isRecord(value)) return null;
  return parseAuthServerMetadata(
    {
      issuer: value.issuer,
      authorization_endpoint: value.authorizationEndpoint,
      token_endpoint: value.tokenEndpoint,
      registration_endpoint: value.registrationEndpoint,
      revocation_endpoint: value.revocationEndpoint,
      scopes_supported: value.scopesSupported,
      token_endpoint_auth_methods_supported: value.tokenAuthMethods,
      code_challenge_methods_supported: value.pkceMethods,
    },
    typeof value.issuer === 'string' ? value.issuer : ''
  );
}

/** How the delegate should authenticate to the token endpoint. */
export function tokenClientAuth(methods: string[], hasSecret: boolean): 'none' | 'basic' | 'body' {
  if (!hasSecret) return 'none';
  if (methods.length === 0 || methods.includes('client_secret_basic')) return 'basic';
  return 'body';
}

/** The scope string to request: the admin's, else what the server advertises. */
export function scopeToRequest(configured: string | null, metadata: McpOAuthMetadata): string {
  if (configured && configured.trim()) return configured.trim();
  return metadata.scopesSupported.join(' ');
}

// ── tools ──────────────────────────────────────────────────────────────────

/** A tool as a server listed it, trimmed to what registration needs. */
export interface McpListedTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** True only for an explicit `readOnlyHint: true`; anything else is an act. */
  readOnly: boolean;
}

/**
 * A remote server writes its own tool descriptions, and a description goes
 * into every model's context that can see the tool: bounded, so a hostile or
 * careless server cannot spend the window or bury an instruction in a wall
 * of text.
 */
export const MAX_TOOL_DESCRIPTION_CHARS = 2_000;

function clipDescription(text: string): string {
  return text.length > MAX_TOOL_DESCRIPTION_CHARS
    ? `${text.slice(0, MAX_TOOL_DESCRIPTION_CHARS - 1)}…`
    : text;
}

export function parseListedTool(value: unknown): McpListedTool | null {
  if (!isRecord(value) || typeof value.name !== 'string' || !value.name) return null;
  const schema = isRecord(value.inputSchema) ? value.inputSchema : { type: 'object' };
  const annotations = isRecord(value.annotations) ? value.annotations : {};
  const title = typeof annotations.title === 'string' ? annotations.title : '';
  const description = typeof value.description === 'string' ? value.description : title;
  return {
    name: value.name,
    description: clipDescription(description),
    inputSchema: schema,
    readOnly: annotations.readOnlyHint === true,
  };
}

/**
 * A tool as it was cached: the already-trimmed `McpListedTool` shape, which
 * is NOT the wire shape `parseListedTool` reads (there `readOnly` is
 * `annotations.readOnlyHint`). Only an explicit `true` stays a read.
 */
export function parseStoredTool(value: unknown): McpListedTool | null {
  if (!isRecord(value) || typeof value.name !== 'string' || !value.name) return null;
  return {
    name: value.name,
    description: typeof value.description === 'string' ? clipDescription(value.description) : '',
    inputSchema: isRecord(value.inputSchema) ? value.inputSchema : { type: 'object' },
    readOnly: value.readOnly === true,
  };
}

export function parseStoredTools(value: unknown): McpListedTool[] {
  if (!Array.isArray(value)) return [];
  return value.map(parseStoredTool).filter((t): t is McpListedTool => t !== null);
}

/** Cached tool lists older than this are refreshed in the background. */
export const TOOL_LIST_TTL_MS = 15 * 60_000;
