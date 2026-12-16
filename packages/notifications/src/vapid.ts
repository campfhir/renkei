/**
 * why: VAPID keys authenticate the sender to the push service (Apple's,
 * Google's, Mozilla's, whichever a subscriber's browser uses), not any one
 * tenant or person, so they live in `platform_settings` rather than per-tenant
 * storage. The pair is generated on first use so no operator has to run a setup
 * step.
 *
 * security: the public half is harmless to hand to any browser that asks (the
 * vapid-public-key route). The private half is sealed with `@renkei/crypto`'s
 * envelope under the deployment's TOKEN_ENCRYPTION_KEY, the way
 * `connector_configs` seals OAuth secrets.
 */

import { getDataStore } from '@renkei/db';
import webpush from 'web-push';
import { encrypt, decrypt } from '@renkei/crypto';

const SETTINGS_KEY = 'vapid_keys';

interface StoredVapidKeys {
  publicKey: string;
  encryptedPrivateKey: string;
}

function isStoredVapidKeys(value: unknown): value is StoredVapidKeys {
  return (
    typeof value === 'object' &&
    value !== null &&
    'publicKey' in value &&
    'encryptedPrivateKey' in value &&
    typeof value.publicKey === 'string' &&
    typeof value.encryptedPrivateKey === 'string'
  );
}

export interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
}

// why: one pair for the life of the process. Decrypting on every send would
// make every push pay for a query and a decrypt it does not need.
let cached: VapidKeyPair | null = null;

/**
 * invariant: the insert is `ON CONFLICT DO NOTHING`, not an upsert, and every
 * process re-reads the row rather than trusting what it generated. Two
 * processes cold-starting at once must not each write a different pair and
 * leave the loser signing with a key no subscription was created against: a
 * subscription is cryptographically bound to the public key the browser was
 * given at subscribe time.
 */
export async function getVapidKeys(encryptionKey: Buffer): Promise<VapidKeyPair> {
  if (cached) return cached;

  const settings = getDataStore().platformSettings;
  const existing = await settings.get(SETTINGS_KEY);

  if (!existing) {
    const generated = webpush.generateVAPIDKeys();
    const stored: StoredVapidKeys = {
      publicKey: generated.publicKey,
      encryptedPrivateKey: encrypt(generated.privateKey, encryptionKey),
    };
    await settings.insertIfAbsent(SETTINGS_KEY, stored);
  }

  const row = await settings.get(SETTINGS_KEY);
  if (!row) throw new Error(`platform_settings.${SETTINGS_KEY} missing after insert`);

  if (!isStoredVapidKeys(row.value)) {
    throw new Error(`platform_settings.${SETTINGS_KEY} is malformed`);
  }
  const decrypted = decrypt(row.value.encryptedPrivateKey, encryptionKey);
  if (!decrypted.ok) {
    throw new Error('could not decrypt the stored VAPID private key');
  }

  cached = { publicKey: row.value.publicKey, privateKey: decrypted.val };
  return cached;
}

/** why: a test hook, and also of use if the encryption key ever rotates. */
export function invalidateVapidKeyCache(): void {
  cached = null;
}
