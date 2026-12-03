/**
 * An admin's MCP server form, validated. Pure, so the route and its test
 * share one definition of what a server registration may be.
 */

import {
  MCP_AUTH_MODES,
  MCP_ORG_AUTH_KINDS,
  MCP_TRANSPORTS,
  checkIconUrl,
  checkServerUrl,
  isUsableKeyHeader,
  isUsableSecret,
  isValidSlug,
  mcpIconPath,
  readyWithoutSignIn,
  sameOrigin,
  slugify,
  type McpAuthMode,
  type McpOrgAuthKind,
  type McpServer,
  type McpTransport,
} from '@renkei/connector-mcp';
import { isRecord } from '@renkei/guards';

export const MAX_CONTEXT_CHARS = 4000;

export interface ServerInput {
  name: string;
  slug: string | null;
  url: string;
  transport: McpTransport;
  authMode: McpAuthMode;
  context: string;
  scopes: string | null;
  clientId: string | null;
  /** A new secret to seal; null means "leave as is" unless `clearClientSecret`. */
  clientSecret: string | null;
  clearClientSecret: boolean;
  enabled: boolean;
  /** A picture kept somewhere else; null for none. The uploaded one has its own route. */
  iconUrl: string | null;
  /** With `authMode: 'org'`: what the organization's credential is; null otherwise. */
  orgAuthKind: McpOrgAuthKind | null;
  /** With `orgAuthKind: 'header'`: the header the key goes in; null otherwise. */
  orgAuthHeader: string | null;
  /** A new token or key to seal; null means "leave as is" unless `clearOrgCredential`. */
  orgSecret: string | null;
  /** Remove the stored credential (a typed key, or the organization's sign-in). */
  clearOrgCredential: boolean;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function parseServerPayload(body: unknown): { input: ServerInput } | { error: string } {
  if (!isRecord(body)) return { error: 'Send the server as a JSON object.' };
  const name = text(body.name);
  if (!name) return { error: 'Give the server a name.' };
  if (name.length > 120) return { error: 'The name is too long (120 characters at most).' };

  const checked = checkServerUrl(text(body.url));
  if (!checked.ok) return { error: checked.reason };

  const transport = MCP_TRANSPORTS.find((t) => t === body.transport) ?? 'streamable_http';
  if (body.transport !== undefined && transport !== body.transport) {
    return { error: 'The transport must be streamable_http or sse.' };
  }
  const authMode = MCP_AUTH_MODES.find((m) => m === body.authMode) ?? 'oauth';
  if (body.authMode !== undefined && authMode !== body.authMode) {
    return { error: 'The sign-in mode must be oauth, org or none.' };
  }

  let orgAuthKind: McpOrgAuthKind | null = null;
  let orgAuthHeader: string | null = null;
  let orgSecret: string | null = null;
  if (authMode === 'org') {
    orgAuthKind = MCP_ORG_AUTH_KINDS.find((k) => k === body.orgAuthKind) ?? null;
    if (!orgAuthKind) {
      return {
        error:
          'Say what the organization credential is: a token, an API key, a sign-in or client credentials.',
      };
    }
    if (orgAuthKind === 'header') {
      orgAuthHeader = text(body.orgAuthHeader);
      if (!isUsableKeyHeader(orgAuthHeader)) {
        return { error: 'Name the header the API key is sent in, such as X-API-Key.' };
      }
    }
    // A token or a key is typed; a sign-in's tokens come from the sign-in,
    // and client credentials are the client ID and secret, not this field.
    if ((orgAuthKind === 'bearer' || orgAuthKind === 'header') && text(body.orgSecret)) {
      orgSecret = text(body.orgSecret);
      if (!isUsableSecret(orgSecret)) {
        return {
          error: 'The token or key must be one line of plain characters, 4096 at most.',
        };
      }
    }
  }

  const icon = checkIconUrl(text(body.iconUrl));
  if (!icon.ok) return { error: icon.reason };

  const rawSlug = text(body.slug);
  if (rawSlug && !isValidSlug(rawSlug)) {
    return {
      error:
        'The tool prefix must start with a letter and use only lowercase letters, digits and single underscores (32 characters at most).',
    };
  }
  const context = typeof body.context === 'string' ? body.context.trim() : '';
  if (context.length > MAX_CONTEXT_CHARS) {
    return { error: `The context is too long (${MAX_CONTEXT_CHARS} characters at most).` };
  }

  return {
    input: {
      name,
      slug: rawSlug || null,
      url: checked.url,
      transport,
      authMode,
      context,
      scopes: text(body.scopes) || null,
      clientId: text(body.clientId) || null,
      clientSecret: text(body.clientSecret) || null,
      clearClientSecret: body.clearClientSecret === true,
      enabled: body.enabled !== false,
      iconUrl: icon.url,
      orgAuthKind,
      orgAuthHeader,
      orgSecret,
      clearOrgCredential: body.clearOrgCredential === true,
    },
  };
}

/** The slug a new server gets: the one typed, else derived from its name. */
export function slugFor(input: ServerInput): string | null {
  const slug = input.slug ?? slugify(input.name);
  return isValidSlug(slug) ? slug : null;
}

/** What a save does to the organization's stored credential. */
export type OrgCredentialChange =
  { kind: 'keep' } | { kind: 'clear' } | { kind: 'seal'; secret: string };

/**
 * What saving the form does to the credential the organization holds. A
 * credential is for one server, held one way: it does not survive the
 * server moving to another origin, the sign-in mode changing, or the kind
 * of credential changing (a token is not an API key is not a sign-in), and
 * a sign-in, or a token kept for client credentials, does not survive a
 * different OAuth client or different scopes. A new token or key
 * typed into the form replaces whatever was there; a new header name alone
 * keeps the key. `before` is null for a server being created.
 */
export function orgCredentialChange(
  before: Pick<McpServer, 'url' | 'authMode' | 'orgAuthKind' | 'clientId' | 'scopes'> | null,
  input: ServerInput
): OrgCredentialChange {
  if (input.authMode !== 'org')
    return before?.authMode === 'org' ? { kind: 'clear' } : { kind: 'keep' };
  if (input.orgSecret) return { kind: 'seal', secret: input.orgSecret };
  if (before === null) return { kind: 'keep' };
  if (input.clearOrgCredential) return { kind: 'clear' };
  const moved = !sameOrigin(before.url, input.url);
  const kindChanged = before.authMode !== 'org' || before.orgAuthKind !== input.orgAuthKind;
  const clientChanged =
    (input.orgAuthKind === 'oauth' || input.orgAuthKind === 'client') &&
    ((input.clientId !== null && input.clientId !== before.clientId) ||
      input.clientSecret !== null ||
      input.clearClientSecret ||
      input.scopes !== before.scopes);
  return moved || kindChanged || clientChanged ? { kind: 'clear' } : { kind: 'keep' };
}

/**
 * The pictures to try for a server, in order: the one kept elsewhere, then
 * the uploaded one. `version` changes when either does, so a browser does
 * not go on showing the old upload.
 */
export function iconSources(
  server: Pick<McpServer, 'slug' | 'iconUrl' | 'hasIcon' | 'updatedAt'>
): string[] {
  const uploaded = `${mcpIconPath(server.slug, 'uploaded')}&v=${server.updatedAt.getTime()}`;
  return [...(server.iconUrl ? [server.iconUrl] : []), ...(server.hasIcon ? [uploaded] : [])];
}

/** What the admin screens may know about a server: everything but the secret. */
export function serverSummary(server: McpServer) {
  return {
    id: server.id,
    slug: server.slug,
    name: server.name,
    url: server.url,
    transport: server.transport,
    authMode: server.authMode,
    context: server.context,
    scopes: server.scopes,
    clientId: server.clientId,
    hasClientSecret: server.hasClientSecret,
    enabled: server.enabled,
    iconUrl: server.iconUrl,
    hasIcon: server.hasIcon,
    iconSources: iconSources(server),
    orgAuthKind: server.orgAuthKind,
    orgAuthHeader: server.orgAuthHeader,
    hasOrgCredential: server.hasOrgCredential,
    /** Whether people are offered it as set up; always true where each person signs in. */
    ready: server.authMode === 'oauth' || readyWithoutSignIn(server),
    discovered: server.oauth !== null,
    issuer: server.oauth?.issuer ?? null,
    supportsRegistration: Boolean(server.oauth?.registrationEndpoint),
    updatedAt: server.updatedAt.toISOString(),
  };
}

export type ServerSummary = ReturnType<typeof serverSummary>;
