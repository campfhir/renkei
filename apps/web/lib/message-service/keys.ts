/**
 * The keys the app signs with as a client of the message service. The
 * app makes them itself: the private half never leaves the database,
 * where it is sealed under the org secrets key, and the public half is
 * published at /api/auth/jwks for the service to check a signature
 * against. Nobody handles key material.
 *
 * The newest key signs. An older one stays published until an
 * administrator removes it, so a service that read the key set before
 * the new key was made still knows the key it is shown.
 */

import { calculateJwkThumbprint, exportJWK, exportPKCS8, generateKeyPair, importPKCS8 } from 'jose';
import type { JWK } from 'jose';
import { AAD_PURPOSE, aadFor, decryptBoundValue, encrypt, loadKeyring } from '@renkei/crypto';
import { getDataStore } from '@renkei/db';
import { isRecord } from '@renkei/guards';

export const SIGNING_ALGORITHM = 'RS256';
export const KEY_SET_PATH = '/api/auth/jwks';

const aad = (kid: string) => aadFor(AAD_PURPOSE.messageSigningKey, kid);

export interface SigningKeySummary {
  kid: string;
  createdAt: Date;
  /** The newest: the one assertions are signed with. */
  signs: boolean;
}

export async function listSigningKeys(): Promise<SigningKeySummary[]> {
  const keys = await getDataStore().messageSigningKeys.list();
  return keys.map((key, index) => ({ kid: key.kid, createdAt: key.createdAt, signs: index === 0 }));
}

/** What /api/auth/jwks answers: every key's public half. */
export async function publishedKeySet(): Promise<{ keys: JWK[] }> {
  const keys = await getDataStore().messageSigningKeys.list();
  return { keys: keys.map((key) => key.publicJwk).filter(isRecord) };
}

/** Make a key and keep it; from now on it is the one that signs. Throws when it cannot be sealed. */
export async function addSigningKey(createdBy: string, now: Date): Promise<SigningKeySummary> {
  const keyring = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyring.ok) throw new Error('TOKEN_ENCRYPTION_KEY is missing or not a key');
  const pair = await generateKeyPair(SIGNING_ALGORITHM, { modulusLength: 2048, extractable: true });
  const jwk = await exportJWK(pair.publicKey);
  const kid = await calculateJwkThumbprint(jwk);
  await getDataStore().messageSigningKeys.add({
    kid,
    publicJwk: { ...jwk, kid, alg: SIGNING_ALGORITHM, use: 'sig' },
    sealedPrivateKey: encrypt(await exportPKCS8(pair.privateKey), keyring.val, aad(kid)),
    createdBy,
    createdAt: now,
  });
  return { kid, createdAt: now, signs: true };
}

export type KeyRemoval = 'removed' | 'missing' | 'signs';

/** Take an older key out of the key set. The key that signs stays: make a new one first. */
export async function removeSigningKey(kid: string): Promise<KeyRemoval> {
  const keys = await getDataStore().messageSigningKeys.list();
  if (keys[0]?.kid === kid) return 'signs';
  return (await getDataStore().messageSigningKeys.remove(kid)) ? 'removed' : 'missing';
}

export interface Signer {
  kid: string;
  key: CryptoKey;
}

/** The key that signs, opened; null when there is none yet or it cannot be opened. */
export async function currentSigner(): Promise<Signer | null> {
  const newest = (await getDataStore().messageSigningKeys.list())[0];
  if (!newest) return null;
  const keyring = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyring.ok) return null;
  const pem = decryptBoundValue(newest.sealedPrivateKey, keyring.val, aad(newest.kid));
  if (!pem.ok) return null;
  return { kid: newest.kid, key: await importPKCS8(pem.val, SIGNING_ALGORITHM) };
}
