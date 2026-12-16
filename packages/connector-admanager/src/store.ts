/**
 * security: everything returns Result and every uncertain outcome denies.
 * A storage error is an error (not "no instances"), and a row that fails
 * validation poisons the read rather than being skipped.
 *
 * invariant: there is no authorization model here. Operators register an
 * instance's connection details; each person stores their OWN ADManager
 * Plus authtoken for it (the connection row), and ADManager Plus's own
 * authtoken scope plus the technician's delegated rights are the sole
 * authority on what that account may do. A connection row also carries the
 * person's LLM-exposure choice, which the tool layer reads and the
 * worker's request path deliberately does not.
 */

import { getDataStore, type AdManagerInstanceRecord } from '@renkei/db';
import { ok, err, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { normalizePermissions, type AdManagerPermission } from './permissions';
import { readInstanceSettings } from './types';
import type { InstanceConnection, AdManagerInstanceSummary } from './types';
import { isRecord } from '@renkei/guards';

export type StoreError = 'DB_ERROR' | 'MALFORMED_ROW';

export interface InstanceRow {
  summary: AdManagerInstanceSummary;
  /** invariant: the pinned CA certificate (PEM); null when none is registered. */
  caPem: string | null;
  settings: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

function summaryFromRecord(row: AdManagerInstanceRecord): AdManagerInstanceSummary {
  return {
    id: row.id,
    name: row.name,
    environment: row.environment,
    baseUrl: row.baseUrl,
    tlsVerify: row.tlsVerify,
    hasCustomCa: typeof row.caPem === 'string' && row.caPem.trim().length > 0,
    allowInsecureHttp: row.allowInsecureHttp,
    resetPasswordTemplateName: readInstanceSettings(row.settings).resetPasswordTemplateName,
    enabled: row.enabled,
  };
}

function connectionFromRecord(row: {
  technicianName: string;
  permissions: unknown;
}): Result<InstanceConnection, StoreError> {
  if (!Array.isArray(row.permissions)) return err('MALFORMED_ROW' as const);
  // security: unknown ids (a permission removed from the catalog) are dropped
  // rather than poisoning the row: less access, never more.
  return ok({
    technicianName: row.technicianName,
    permissions: normalizePermissions(row.permissions),
  });
}

function rowFromRecord(row: AdManagerInstanceRecord): InstanceRow {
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
  instance: AdManagerInstanceSummary;
  connection: InstanceConnection;
}

export interface InstanceWithConnection {
  instance: AdManagerInstanceSummary;
  connection: InstanceConnection | null;
}

/**
 * security: listing an instance's existence to everyone is deliberate.
 * Discovery is not a secret in this model, credentials are the gate.
 */
export async function listInstancesWithConnection(
  subject: string
): Promise<Result<InstanceWithConnection[], StoreError>> {
  const rows = await wrapAsync(
    () => getDataStore().adManagerInstances.listWithConnection(subject),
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

/** invariant: the exposure row holds no credential; null if not connected. */
export async function getConnection(
  instanceId: string,
  subject: string
): Promise<Result<InstanceConnection | null, StoreError>> {
  const row = await wrapAsync(
    () => getDataStore().adManagerInstances.getConnection(instanceId, subject),
    'DB_ERROR' as const
  );
  if (!row.ok) return row;
  if (!row.val) return ok(null);
  return connectionFromRecord(row.val);
}

export async function readConnectionCiphertext(
  instanceId: string,
  subject: string
): Promise<Result<string | null, StoreError>> {
  const row = await wrapAsync(
    () => getDataStore().adManagerInstances.getConnection(instanceId, subject),
    'DB_ERROR' as const
  );
  if (!row.ok) return row;
  return ok(row.val?.encryptedCredentials ?? null);
}

export interface ConnectionInput {
  /** invariant: the sealed credential document, never the plain token. */
  encryptedCredentials: string;

  technicianName: string;
  permissions: readonly AdManagerPermission[];
}

export async function upsertConnection(
  instanceId: string,
  subject: string,
  input: ConnectionInput
): Promise<Result<void, StoreError>> {
  const written = await wrapAsync(
    () =>
      getDataStore().adManagerInstances.upsertConnection(instanceId, subject, {
        encryptedCredentials: input.encryptedCredentials,
        technicianName: input.technicianName,
        permissions: [...input.permissions],
      }),
    'DB_ERROR' as const
  );
  if (!written.ok) return written;
  return ok();
}

export async function updateConnectionPermissions(
  instanceId: string,
  subject: string,
  permissions: readonly AdManagerPermission[]
): Promise<Result<boolean, StoreError>> {
  const updated = await wrapAsync(
    () =>
      getDataStore().adManagerInstances.updateConnectionPermissions(instanceId, subject, [
        ...permissions,
      ]),
    'DB_ERROR' as const
  );
  if (!updated.ok) return updated;
  return ok(updated.val > 0);
}

export async function deleteConnection(
  instanceId: string,
  subject: string
): Promise<Result<boolean, StoreError>> {
  const deleted = await wrapAsync(
    () => getDataStore().adManagerInstances.deleteConnection(instanceId, subject),
    'DB_ERROR' as const
  );
  if (!deleted.ok) return deleted;
  return ok(deleted.val > 0);
}

export interface ToolExposure {
  /** invariant: any connection at all. The instance list and the lookups register on it. */
  connected: boolean;
  /** invariant: the union of the permissions granted on any connected, enabled instance. */
  permissions: AdManagerPermission[];
}

/**
 * invariant: a tool registers when SOME connected instance grants its
 * permission; the per-instance check happens again on every call.
 */
export async function resolveToolExposure(
  subject: string
): Promise<Result<ToolExposure, StoreError>> {
  const rows = await wrapAsync(
    () => getDataStore().adManagerInstances.connectionPermissions(subject),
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

// security: the admin accessors below are used only behind ROLE_OPERATOR routes.

export async function listInstances(): Promise<Result<InstanceRow[], StoreError>> {
  const rows = await wrapAsync(() => getDataStore().adManagerInstances.list(), 'DB_ERROR' as const);
  if (!rows.ok) return rows;
  return ok(rows.val.map(rowFromRecord));
}

export async function getInstance(
  instanceId: string
): Promise<Result<InstanceRow | null, StoreError>> {
  const row = await wrapAsync(
    () => getDataStore().adManagerInstances.get(instanceId),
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
  /** invariant: null records "no template"; the reset tool then cannot force a change at next logon. */
  resetPasswordTemplateName: string | null;
  enabled: boolean;
}

/**
 * why: written as a whole object on create, but merged over the stored
 * JSON on update (a key set to null is removed rather than stored as
 * null), so any setting a later migration adds under the same column
 * survives an edit from an older form.
 */
const SETTINGS_KEYS = ['resetPasswordTemplateName'] as const;

function settingsFromInput(input: InstanceInput): Record<string, string> {
  return input.resetPasswordTemplateName === null
    ? {}
    : { resetPasswordTemplateName: input.resetPasswordTemplateName };
}

function settingsOf(input: InstanceInput) {
  return { ownedKeys: [...SETTINGS_KEYS], values: settingsFromInput(input) };
}

export async function createInstance(
  input: InstanceInput
): Promise<Result<string, StoreError | 'DUPLICATE_NAME'>> {
  const inserted = await wrapAsync(
    () => getDataStore().adManagerInstances.create({ ...input, settings: settingsOf(input) }),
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
    () =>
      getDataStore().adManagerInstances.update(instanceId, {
        ...input,
        settings: settingsOf(input),
      }),
    'DB_ERROR' as const
  );
  if (!updated.ok) {
    return isDuplicateName(updated.err.cause) ? err('DUPLICATE_NAME' as const) : updated;
  }
  return ok(updated.val > 0);
}

export async function deleteInstance(instanceId: string): Promise<Result<boolean, StoreError>> {
  const deleted = await wrapAsync(
    () => getDataStore().adManagerInstances.delete(instanceId),
    'DB_ERROR' as const
  );
  if (!deleted.ok) return deleted;
  return ok(deleted.val > 0);
}
