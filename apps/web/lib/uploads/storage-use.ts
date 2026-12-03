/**
 * What a person stores against the organization's allowance, read for
 * the checks at the start of an upload, a copy and a hand-over, and for
 * the Artifacts page (storage-allowance.ts says what the numbers mean).
 */

import { getDataStore } from '@renkei/db';
import { getOrgSettings, DEFAULT_ORG_SETTINGS } from '@renkei/settings';
import type { StorageUse } from './storage-allowance';

export async function storageUse(subject: string): Promise<StorageUse> {
  const store = getDataStore();
  const [owned, reservedBytes, settings] = await Promise.all([
    store.artifacts.ownedTotals(subject),
    store.uploads.reservedBytes(subject),
    getOrgSettings(),
  ]);
  return {
    usedBytes: owned.bytes,
    reservedBytes,
    quotaBytes: settings.ok
      ? settings.val.storageQuotaBytes
      : DEFAULT_ORG_SETTINGS.storageQuotaBytes,
  };
}
