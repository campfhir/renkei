/**
 * why: which connectors an org runs, and with what credentials, is org-admin
 * policy, so it is stored in the database rather than the environment
 * (RENKEI.md Decision #13).
 *
 * invariant: secrets are sealed with the deployment key in the same secretbox
 * envelope as provider grants; `settings` stays inspectable jsonb for
 * everything non-secret.
 *
 * why: consumers cache reads briefly (see readConnectorConfigCached) so
 * per-event lookups don't turn into per-event queries. A config change takes
 * effect within the TTL, which beats a process restart.
 */

import { configCacheTtlMs as storeConfigCacheTtlMs, getDataStore } from '@renkei/db';
import { AAD_PURPOSE, aadFor, decryptBound, encrypt } from '@renkei/crypto';
import { ok, err, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { isRecord } from '@renkei/guards';

export interface ConnectorConfig {
  connector: string;
  enabled: boolean;
  /** invariant: non-secret and inspectable. */
  settings: Record<string, unknown>;
  /** invariant: decrypted values (tokens, webhook secrets). */
  secrets: Record<string, string>;
}

export type ConnectorConfigError = 'DB_ERROR' | 'DECRYPTION_ERROR';

function readStringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') out[key] = entry;
  }
  return out;
}

/**
 * security: a connector's secrets are sealed bound to this purpose and the
 * connector name (audit R-04), so the blob opens only as this connector's
 * row. Rows sealed before still open (legacy v1/v2) until `rewrap --aad` or
 * the next admin save re-seals them.
 */
export function connectorSecretsAad(connector: string): string {
  return aadFor(AAD_PURPOSE.connectorConfig, connector);
}

export async function getConnectorConfig(
  connector: string,
  encryptionKey: Buffer
): Promise<Result<ConnectorConfig | null, ConnectorConfigError>> {
  const rowResult = await wrapAsync(
    () => getDataStore().connectorConfigs.get(connector),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return rowResult;

  const row = rowResult.val;
  if (!row) return ok(null);

  const sealed = decryptBound(row.encryptedSecrets, encryptionKey, connectorSecretsAad(connector));
  if (!sealed.ok) {
    return err('DECRYPTION_ERROR' as const, {
      message: `${connector} secrets did not decrypt: ${sealed.err.message ?? sealed.err.type}`,
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(sealed.val.value);
  } catch {
    return err('DECRYPTION_ERROR' as const, { message: `${connector} secrets are not JSON` });
  }

  return ok({
    connector,
    enabled: row.enabled,
    settings: isRecord(row.settings) ? { ...row.settings } : {},
    secrets: readStringRecord(parsed),
  });
}

export async function setConnectorConfig(
  connector: string,
  config: { enabled: boolean; settings: Record<string, unknown>; secrets: Record<string, string> },
  encryptionKey: Buffer
): Promise<Result<void, 'DB_ERROR'>> {
  const encryptedSecrets = encrypt(
    JSON.stringify(config.secrets),
    encryptionKey,
    connectorSecretsAad(connector)
  );
  const result = await wrapAsync(
    () =>
      getDataStore().connectorConfigs.upsert({
        connector,
        enabled: config.enabled,
        settings: config.settings,
        encryptedSecrets,
      }),
    'DB_ERROR' as const
  );

  if (!result.ok) return result;
  return ok();
}

interface CacheEntry {
  value: ConnectorConfig | null;
  expiresAt: number;
}

const configCache = new Map<string, CacheEntry>();

export const CONFIG_CACHE_TTL_MS = 60_000;

/** why: RENKEI_CONFIG_CACHE_TTL_MS overrides the default; the browser suite sets 0. */
export function configCacheTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  return storeConfigCacheTtlMs(CONFIG_CACHE_TTL_MS, env);
}

/**
 * invariant: only successful reads are cached. An error must not be
 * remembered as "not configured".
 */
export async function readConnectorConfigCached(
  connector: string,
  encryptionKey: Buffer
): Promise<Result<ConnectorConfig | null, ConnectorConfigError>> {
  const cached = configCache.get(connector);
  if (cached && cached.expiresAt > Date.now()) return ok(cached.value);

  const result = await getConnectorConfig(connector, encryptionKey);
  if (result.ok) {
    configCache.set(connector, { value: result.val, expiresAt: Date.now() + configCacheTtlMs() });
  }
  return result;
}

export function invalidateConnectorConfigCache(connector?: string): void {
  if (!connector) configCache.clear();
  else configCache.delete(connector);
}
