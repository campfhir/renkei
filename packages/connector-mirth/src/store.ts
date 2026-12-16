/**
 * invariant: the data store (`getDataStore().mirthInstances`) keeps and
 * returns rows, and this file validates them into the connector's types.
 * Everything returns Result and every uncertain outcome denies: a storage
 * error is an error (not "no instances"), and a row that fails validation
 * poisons the read and is not skipped.
 *
 * security: there is no authorization model here. Operators register an
 * instance's connection details, each person stores their own Mirth
 * credential for it (the connection row), and the Mirth server is the sole
 * authority on what that account may do. A connection row also carries the
 * person's LLM-exposure choice, which the tool layer reads and the
 * worker's request path deliberately does not.
 */

import { getDataStore, type MirthInstanceRecord } from '@renkei/db';
import { ok, err, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { normalizePermissions, type MirthPermission } from './permissions';
import type { InstanceConnection, MirthInstanceSummary } from './types';
import { isRecord } from '@renkei/guards';

export type StoreError = 'DB_ERROR' | 'MALFORMED_ROW';

export interface InstanceRow {
  summary: MirthInstanceSummary;
  /** invariant: the pinned CA certificate as PEM; null when none is registered. */
  caPem: string | null;
  settings: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

function summaryFromRecord(row: MirthInstanceRecord): MirthInstanceSummary {
  return {
    id: row.id,
    name: row.name,
    environment: row.environment,
    baseUrl: row.baseUrl,
    tlsVerify: row.tlsVerify,
    hasCustomCa: typeof row.caPem === 'string' && row.caPem.trim().length > 0,
    allowInsecureHttp: row.allowInsecureHttp,
    enabled: row.enabled,
  };
}

function connectionFromRecord(row: {
  username: string;
  permissions: unknown;
}): Result<InstanceConnection, StoreError> {
  if (!Array.isArray(row.permissions)) return err('MALFORMED_ROW' as const);
  // security: unknown ids (a permission removed from the catalog) are
  // dropped and do not poison the row: less access, never more.
  return ok({ username: row.username, permissions: normalizePermissions(row.permissions) });
}

function rowFromRecord(row: MirthInstanceRecord): InstanceRow {
  return {
    summary: summaryFromRecord(row),
    caPem: typeof row.caPem === 'string' && row.caPem.trim() ? row.caPem : null,
    settings: isRecord(row.settings) ? { ...row.settings } : {},
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** invariant: the name is the only unique key a write here can hit. */
function isDuplicateName(cause: unknown): boolean {
  return isRecord(cause) && cause.code === '23505';
}

export interface ConnectedInstance {
  instance: MirthInstanceSummary;
  connection: InstanceConnection;
}

export interface InstanceWithConnection {
  instance: MirthInstanceSummary;
  connection: InstanceConnection | null;
}

/**
 * security: listing an instance's existence to everyone is deliberate.
 * Discovery is not a secret in this model; credentials are the gate.
 */
export async function listInstancesWithConnection(
  subject: string
): Promise<Result<InstanceWithConnection[], StoreError>> {
  const rows = await wrapAsync(
    () => getDataStore().mirthInstances.listWithConnection(subject),
    'DB_ERROR' as const
  );
  if (!rows.ok) return rows;

  const instances: InstanceWithConnection[] = [];
  for (const row of rows.val) {
    const summary = summaryFromRecord(row.instance);
    if (!row.connection) {
      instances.push({ instance: summary, connection: null });
      continue;
    }
    const connection = connectionFromRecord(row.connection);
    if (!connection.ok) return connection;
    instances.push({ instance: summary, connection: connection.val });
  }
  return ok(instances);
}

export async function listConnectedInstances(
  subject: string
): Promise<Result<ConnectedInstance[], StoreError>> {
  const all = await listInstancesWithConnection(subject);
  if (!all.ok) return all;
  return ok(
    all.val.flatMap((entry) =>
      entry.connection ? [{ instance: entry.instance, connection: entry.connection }] : []
    )
  );
}

/** invariant: carries no credential; null means not connected. */
export async function getConnection(
  instanceId: string,
  subject: string
): Promise<Result<InstanceConnection | null, StoreError>> {
  const row = await wrapAsync(
    () => getDataStore().mirthInstances.getConnection(instanceId, subject),
    'DB_ERROR' as const
  );
  if (!row.ok) return row;
  if (!row.val) return ok(null);
  return connectionFromRecord(row.val);
}

/** security: the sealed credential, which only the worker decrypts. */
export async function readConnectionCiphertext(
  instanceId: string,
  subject: string
): Promise<Result<string | null, StoreError>> {
  const row = await wrapAsync(
    () => getDataStore().mirthInstances.getConnection(instanceId, subject),
    'DB_ERROR' as const
  );
  if (!row.ok) return row;
  return ok(row.val?.encryptedCredentials ?? null);
}

export interface ConnectionInput {
  /** invariant: the sealed credential document, as encryptCredentials outputs it. */
  encryptedCredentials: string;

  username: string;
  permissions: readonly MirthPermission[];
}

export async function upsertConnection(
  instanceId: string,
  subject: string,
  input: ConnectionInput
): Promise<Result<void, StoreError>> {
  const written = await wrapAsync(
    () =>
      getDataStore().mirthInstances.upsertConnection(instanceId, subject, {
        encryptedCredentials: input.encryptedCredentials,
        username: input.username,
        permissions: [...input.permissions],
      }),
    'DB_ERROR' as const
  );
  if (!written.ok) return written;
  return ok();
}

/** invariant: the stored credential is kept. */
export async function updateConnectionPermissions(
  instanceId: string,
  subject: string,
  permissions: readonly MirthPermission[]
): Promise<Result<boolean, StoreError>> {
  const updated = await wrapAsync(
    () =>
      getDataStore().mirthInstances.updateConnectionPermissions(instanceId, subject, [
        ...permissions,
      ]),
    'DB_ERROR' as const
  );
  if (!updated.ok) return updated;
  return ok(updated.val > 0);
}

/** invariant: the credential goes with the connection. */
export async function deleteConnection(
  instanceId: string,
  subject: string
): Promise<Result<boolean, StoreError>> {
  const deleted = await wrapAsync(
    () => getDataStore().mirthInstances.deleteConnection(instanceId, subject),
    'DB_ERROR' as const
  );
  if (!deleted.ok) return deleted;
  return ok(deleted.val > 0);
}

export interface ToolExposure {
  /** invariant: any connection at all; with it the instance list and the lookups register. */
  connected: boolean;
  /** invariant: the union over every connected, enabled instance. */
  permissions: MirthPermission[];
}

/**
 * security: a tool registers when some connected instance grants its
 * permission. The MCP transport asks this per connection setup, and the
 * per-instance check happens again on every call.
 */
export async function resolveToolExposure(
  subject: string
): Promise<Result<ToolExposure, StoreError>> {
  const rows = await wrapAsync(
    () => getDataStore().mirthInstances.connectionPermissions(subject),
    'DB_ERROR' as const
  );
  if (!rows.ok) return rows;

  const granted: unknown[] = [];
  for (const permissions of rows.val) {
    if (!Array.isArray(permissions)) return err('MALFORMED_ROW' as const);
    granted.push(...permissions);
  }
  return ok({ connected: rows.val.length > 0, permissions: normalizePermissions(granted) });
}

// security: the accessors below are admin ones, used only behind ROLE_OPERATOR routes.

export async function listInstances(): Promise<Result<InstanceRow[], StoreError>> {
  const rows = await wrapAsync(() => getDataStore().mirthInstances.list(), 'DB_ERROR' as const);
  if (!rows.ok) return rows;
  return ok(rows.val.map(rowFromRecord));
}

export async function getInstance(
  instanceId: string
): Promise<Result<InstanceRow | null, StoreError>> {
  const row = await wrapAsync(
    () => getDataStore().mirthInstances.get(instanceId),
    'DB_ERROR' as const
  );
  if (!row.ok) return row;
  return ok(row.val ? rowFromRecord(row.val) : null);
}

export interface InstanceInput {
  name: string;
  environment: string;
  baseUrl: string;
  tlsVerify: boolean;
  /** invariant: null clears a pinned CA; undefined keeps whatever is stored. */
  caPem: string | null | undefined;
  allowInsecureHttp: boolean;
  enabled: boolean;
}

export async function createInstance(
  input: InstanceInput
): Promise<Result<string, StoreError | 'DUPLICATE_NAME'>> {
  const inserted = await wrapAsync(
    () => getDataStore().mirthInstances.create(input),
    'DB_ERROR' as const
  );
  if (!inserted.ok) {
    return isDuplicateName(inserted.err.cause) ? err('DUPLICATE_NAME' as const) : inserted;
  }
  return ok(inserted.val);
}

export async function updateInstance(
  instanceId: string,
  input: InstanceInput
): Promise<Result<boolean, StoreError | 'DUPLICATE_NAME'>> {
  const updated = await wrapAsync(
    () => getDataStore().mirthInstances.update(instanceId, input),
    'DB_ERROR' as const
  );
  if (!updated.ok) {
    return isDuplicateName(updated.err.cause) ? err('DUPLICATE_NAME' as const) : updated;
  }
  return ok(updated.val > 0);
}

export async function deleteInstance(instanceId: string): Promise<Result<boolean, StoreError>> {
  const deleted = await wrapAsync(
    () => getDataStore().mirthInstances.delete(instanceId),
    'DB_ERROR' as const
  );
  if (!deleted.ok) return deleted;
  return ok(deleted.val > 0);
}
