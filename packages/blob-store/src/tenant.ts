/**
 * invariant: the org's own row comes first: an operator configures Azure Blob
 * Storage on the Organization → Storage page, and the row lives in
 * `connector_configs` under the `blob-storage` key, its account key sealed like
 * every other connector secret. The environment (config.ts) remains the
 * fallback, so a single-org deployment can still wire storage on the
 * containers. Neither configured means closed: uploads are off, tools' files
 * are not kept, and the model is told not to produce any.
 *
 * invariant: the store is built once per configuration and kept on globalThis
 * like the environment singleton. The connector-config cache's TTL bounds how
 * long a saved change takes to reach a running process, and the admin route
 * drops that cache in the process that saved.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { loadKeyring } from '@renkei/crypto';
import { readConnectorConfigCached } from '@renkei/connector-config';
import { blobStoreConfig, type BlobStoreConfig } from './config';
import { createAzureBlobStore } from './azure';
import { createLocalBlobStore } from './local';
import type { BlobStore } from './contract';

export const BLOB_STORAGE_CONNECTOR = 'blob-storage';

interface TenantStoreState {
  store: BlobStore;
  fingerprint: string;
}

declare global {
  var __renkeiTenantBlobStore: TenantStoreState | undefined;
}

/**
 * security: the settings as the admin page reads and writes them carry no
 * secret.
 */
export interface StoredBlobSettings {
  provider: 'azure';
  account: string;
  container: string;
  endpoint: string | null;
}

/**
 * why: validated the same way as the environment's: the row's fields are laid
 * over an empty environment and read back.
 */
export function blobStoreConfigOfRow(
  settings: Record<string, unknown>,
  secrets: Record<string, string>
): Result<BlobStoreConfig, 'BLOB_UNCONFIGURED'> {
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value : undefined;
  return blobStoreConfig({
    BLOB_STORE_PROVIDER: text(settings.provider) ?? 'azure',
    AZURE_BLOB_ACCOUNT: text(settings.account),
    AZURE_BLOB_KEY: text(secrets.key),
    AZURE_BLOB_CONTAINER: text(settings.container),
    AZURE_BLOB_ENDPOINT: text(settings.endpoint),
  });
}

export async function resolveTenantBlobConfig(): Promise<
  Result<BlobStoreConfig, 'BLOB_UNCONFIGURED'>
> {
  const key = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (key.ok) {
    const row = await readConnectorConfigCached(BLOB_STORAGE_CONNECTOR, key.val);
    if (row.ok && row.val && row.val.enabled) {
      return blobStoreConfigOfRow(row.val.settings, row.val.secrets);
    }
  }
  return blobStoreConfig();
}

/**
 * why: takes any configuration, however it was arrived at: the admin page's
 * test uses this.
 */
export function blobStoreFor(config: BlobStoreConfig): BlobStore {
  return config.provider === 'local' ? createLocalBlobStore(config) : createAzureBlobStore(config);
}

export async function resolveTenantBlobStore(): Promise<Result<BlobStore, 'BLOB_UNCONFIGURED'>> {
  const config = await resolveTenantBlobConfig();
  if (!config.ok) return config;
  const fingerprint = JSON.stringify(config.val);
  const known = globalThis.__renkeiTenantBlobStore;
  if (known && known.fingerprint === fingerprint) return ok(known.store);
  const store = blobStoreFor(config.val);
  globalThis.__renkeiTenantBlobStore = { store, fingerprint };
  return ok(store);
}

export async function tenantBlobStoreConfigured(): Promise<boolean> {
  return (await resolveTenantBlobConfig()).ok;
}

/** why: a test hook. */
export function resetTenantBlobStores(): void {
  globalThis.__renkeiTenantBlobStore = undefined;
}

export function tenantBlobStoreUnavailable(): Result<never, 'BLOB_UNCONFIGURED'> {
  return err('BLOB_UNCONFIGURED' as const, {
    message: 'No file storage is configured for this organization.',
  });
}
