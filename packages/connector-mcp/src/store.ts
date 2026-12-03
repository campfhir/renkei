/**
 * MCP servers and each person's cached tool list, through the data store
 * (`getDataStore().mcpServers`): the store keeps and returns rows, this
 * file narrows them into the connector's vocabulary. Everything returns a
 * Result; a storage error is an error, never "no servers".
 *
 * An admin's registration holds no per-person secret. The OAuth client
 * secret, when the server issued one, is sealed with the deployment key
 * (the `encrypted_secrets` idiom) and only ever opened by the delegate,
 * which performs the token exchange and refresh.
 */

import { getDataStore, type McpServerRecord } from '@renkei/db';
import { ok, err, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import {
  MCP_AUTH_MODES,
  MCP_TRANSPORTS,
  parseStoredTools,
  readStoredOAuth,
  MCP_ORG_AUTH_KINDS,
  type McpAuthMode,
  type McpIconType,
  type McpListedTool,
  type McpOrgAuthKind,
  type McpOAuthMetadata,
  type McpTransport,
} from './pure';

export type StoreError = 'DB_ERROR' | 'SLUG_TAKEN' | 'NOT_FOUND';

export interface McpServer {
  id: string;
  slug: string;
  name: string;
  url: string;
  transport: McpTransport;
  authMode: McpAuthMode;
  /** The admin's additional context, searched and shown with the server's tools. */
  context: string;
  oauth: McpOAuthMetadata | null;
  clientId: string | null;
  hasClientSecret: boolean;
  scopes: string | null;
  enabled: boolean;
  /** A picture kept somewhere else (https); shown where it loads. */
  iconUrl: string | null;
  /** Whether a picture was uploaded: shown where there is no reference, or it does not load. */
  hasIcon: boolean;
  /** With `authMode: 'org'`: what the organization's credential is. */
  orgAuthKind: McpOrgAuthKind | null;
  /** With `orgAuthKind: 'header'`: the header the key is sent in. */
  orgAuthHeader: string | null;
  /** Whether the organization's credential is stored (a key typed in, or a sign-in completed). */
  hasOrgCredential: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function fromRecord(row: McpServerRecord): McpServer {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    url: row.url,
    transport: MCP_TRANSPORTS.find((t) => t === row.transport) ?? 'streamable_http',
    authMode: MCP_AUTH_MODES.find((m) => m === row.authMode) ?? 'oauth',
    context: row.context,
    oauth: readStoredOAuth(row.oauth),
    clientId: row.clientId,
    hasClientSecret: Boolean(row.encryptedClientSecret),
    scopes: row.scopes,
    enabled: row.enabled,
    iconUrl: row.iconUrl,
    hasIcon: Boolean(row.iconType),
    orgAuthKind: MCP_ORG_AUTH_KINDS.find((k) => k === row.orgAuthKind) ?? null,
    orgAuthHeader: row.orgAuthHeader,
    hasOrgCredential: Boolean(row.encryptedOrgCredential),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listServers(): Promise<Result<McpServer[], StoreError>> {
  const rows = await wrapAsync(() => getDataStore().mcpServers.list(), 'DB_ERROR' as const);
  return rows.ok ? ok(rows.val.map(fromRecord)) : rows;
}

export async function getServer(id: string): Promise<Result<McpServer | null, StoreError>> {
  const row = await wrapAsync(() => getDataStore().mcpServers.get(id), 'DB_ERROR' as const);
  return row.ok ? ok(row.val ? fromRecord(row.val) : null) : row;
}

export async function getServerBySlug(slug: string): Promise<Result<McpServer | null, StoreError>> {
  const row = await wrapAsync(() => getDataStore().mcpServers.getBySlug(slug), 'DB_ERROR' as const);
  return row.ok ? ok(row.val ? fromRecord(row.val) : null) : row;
}

/** The sealed client secret, for the delegate alone. */
export async function getSealedClientSecret(
  id: string
): Promise<Result<string | null, StoreError>> {
  const row = await wrapAsync(() => getDataStore().mcpServers.get(id), 'DB_ERROR' as const);
  return row.ok ? ok(row.val?.encryptedClientSecret ?? null) : row;
}

/** The organization's sealed credential and what kind it is, for the delegate alone. */
export async function getSealedOrgCredential(
  id: string
): Promise<
  Result<{ kind: McpOrgAuthKind; header: string | null; sealed: string } | null, StoreError>
> {
  const row = await wrapAsync(() => getDataStore().mcpServers.get(id), 'DB_ERROR' as const);
  if (!row.ok) return row;
  const kind = MCP_ORG_AUTH_KINDS.find((k) => k === row.val?.orgAuthKind);
  const sealed = row.val?.encryptedOrgCredential;
  if (!kind || !sealed) return ok(null);
  return ok({ kind, header: row.val?.orgAuthHeader ?? null, sealed });
}

export interface NewServer {
  slug: string;
  name: string;
  url: string;
  transport: McpTransport;
  authMode: McpAuthMode;
  context: string;
  scopes: string | null;
  clientId: string | null;
  /** Already sealed; null leaves a public client. */
  encryptedClientSecret: string | null;
  enabled: boolean;
  iconUrl?: string | null;
  orgAuthKind?: McpOrgAuthKind | null;
  orgAuthHeader?: string | null;
  /** Already sealed with the deployment key; null when there is none yet. */
  encryptedOrgCredential?: string | null;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

export async function createServer(input: NewServer): Promise<Result<McpServer, StoreError>> {
  try {
    return ok(fromRecord(await getDataStore().mcpServers.create(input)));
  } catch (error) {
    if (isUniqueViolation(error)) return err('SLUG_TAKEN' as const);
    return err('DB_ERROR' as const, {
      message: error instanceof Error ? error.message : String(error),
      cause: error,
    });
  }
}

export interface ServerPatch {
  name?: string;
  url?: string;
  transport?: McpTransport;
  authMode?: McpAuthMode;
  context?: string;
  scopes?: string | null;
  enabled?: boolean;
  clientId?: string | null;
  /** `undefined` keeps the stored secret; `null` clears it. */
  encryptedClientSecret?: string | null;
  /** Discovery's answer; `null` clears it (the URL changed). */
  oauth?: McpOAuthMetadata | null;
  iconUrl?: string | null;
  orgAuthKind?: McpOrgAuthKind | null;
  orgAuthHeader?: string | null;
  /** `undefined` keeps the stored credential; `null` clears it. */
  encryptedOrgCredential?: string | null;
}

export async function updateServer(
  id: string,
  patch: ServerPatch
): Promise<Result<McpServer, StoreError>> {
  const row = await wrapAsync(
    () => getDataStore().mcpServers.update(id, patch),
    'DB_ERROR' as const
  );
  if (!row.ok) return row;
  return row.val ? ok(fromRecord(row.val)) : err('NOT_FOUND' as const);
}

export async function deleteServer(id: string): Promise<Result<void, StoreError>> {
  const deleted = await wrapAsync(() => getDataStore().mcpServers.delete(id), 'DB_ERROR' as const);
  return deleted.ok ? ok(undefined) : deleted;
}

// ── a server's uploaded picture ────────────────────────────────────────────

export interface ServerIcon {
  contentType: McpIconType;
  bytes: Uint8Array;
}

/** Store the uploaded picture, or with null remove it. */
export async function setServerIcon(
  id: string,
  icon: ServerIcon | null
): Promise<Result<McpServer, StoreError>> {
  const row = await wrapAsync(
    () =>
      getDataStore().mcpServers.setIcon(
        id,
        icon && {
          contentType: icon.contentType,
          data: Buffer.from(icon.bytes).toString('base64'),
        }
      ),
    'DB_ERROR' as const
  );
  if (!row.ok) return row;
  return row.val ? ok(fromRecord(row.val)) : err('NOT_FOUND' as const);
}

/** The uploaded picture's bytes and media type; null when there is none. */
export async function getServerIcon(
  id: string
): Promise<Result<{ contentType: string; bytes: Uint8Array } | null, StoreError>> {
  const row = await wrapAsync(() => getDataStore().mcpServers.getIcon(id), 'DB_ERROR' as const);
  if (!row.ok) return row;
  if (!row.val) return ok(null);
  return ok({
    contentType: row.val.contentType,
    bytes: new Uint8Array(Buffer.from(row.val.data, 'base64')),
  });
}

// ── each person's cached tool list ─────────────────────────────────────────

export interface CachedToolList {
  serverId: string;
  tools: McpListedTool[];
  fetchedAt: Date;
}

export async function saveToolList(
  serverId: string,
  subject: string,
  tools: McpListedTool[]
): Promise<Result<void, StoreError>> {
  const saved = await wrapAsync(
    () => getDataStore().mcpServers.saveToolList(serverId, subject, tools),
    'DB_ERROR' as const
  );
  return saved.ok ? ok(undefined) : saved;
}

/** The person's cached lists for every server, keyed by server id. */
export async function getToolLists(
  subject: string
): Promise<Result<Map<string, CachedToolList>, StoreError>> {
  const rows = await wrapAsync(
    () => getDataStore().mcpServers.listToolLists(subject),
    'DB_ERROR' as const
  );
  if (!rows.ok) return rows;
  return ok(
    new Map(
      rows.val.map((row) => [
        row.serverId,
        { serverId: row.serverId, tools: parseStoredTools(row.tools), fetchedAt: row.fetchedAt },
      ])
    )
  );
}

export async function clearToolList(
  serverId: string,
  subject: string
): Promise<Result<void, StoreError>> {
  const deleted = await wrapAsync(
    () => getDataStore().mcpServers.clearToolList(serverId, subject),
    'DB_ERROR' as const
  );
  return deleted.ok ? ok(undefined) : deleted;
}

/** Server ids this person holds a grant on — "connected". */
export async function connectedServerIds(subject: string): Promise<Result<string[], StoreError>> {
  const rows = await wrapAsync(
    () => getDataStore().providerGrants.listForSubject(subject, { providerPrefix: 'mcp:' }),
    'DB_ERROR' as const
  );
  if (!rows.ok) return rows;
  return ok(rows.val.map((r) => r.provider.slice('mcp:'.length)));
}
