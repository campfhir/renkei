/**
 * The keys the app signs with as a client of the message service. The
 * app makes them itself: the private half never leaves the database,
 * where it is sealed under the org secrets key, and the public half is
 * published at /api/auth/jwks for the service to check a signature
 * against. Nobody handles key material.
 *
 * A key is good for ninety days and the next is made before it ends
 * (rotation.ts says when), so the keys turn over with nobody doing
 * anything. An administrator can also make one, which signs at once, and
 * take an older one out.
 */

import { calculateJwkThumbprint, exportJWK, exportPKCS8, generateKeyPair, importPKCS8 } from 'jose';
import type { JWK } from 'jose';
import { AAD_PURPOSE, aadFor, decryptBoundValue, encrypt, loadKeyring } from '@renkei/crypto';
import { getDataStore } from '@renkei/db';
import { isRecord } from '@renkei/guards';
import { keyDue, newKeyTimes, signingKey } from './rotation';

export const SIGNING_ALGORITHM = 'RS256';
export const KEY_SET_PATH = '/api/auth/jwks';

const aad = (kid: string) => aadFor(AAD_PURPOSE.messageSigningKey, kid);

export interface SigningKeySummary {
  kid: string;
  createdAt: Date;
  signsFrom: Date;
  expiresAt: Date;
  /** The one assertions are signed with now. */
  signs: boolean;
}

const unexpired = async (now: Date) =>
  (await getDataStore().messageSigningKeys.list()).filter(
    (key) => key.expiresAt.getTime() > now.getTime()
  );

export async function listSigningKeys(now: Date = new Date()): Promise<SigningKeySummary[]> {
  const keys = await unexpired(now);
  const signer = signingKey(keys, now);
  return keys.map(({ kid, createdAt, signsFrom, expiresAt }) => ({
    kid,
    createdAt,
    signsFrom,
    expiresAt,
    signs: kid === signer?.kid,
  }));
}

/** What /api/auth/jwks answers: the public half of every key that has not expired. */
export async function publishedKeySet(now: Date = new Date()): Promise<{ keys: JWK[] }> {
  return { keys: (await unexpired(now)).map((key) => key.publicJwk).filter(isRecord) };
}

/**
 * Make a key and keep it. One an administrator asks for signs at once;
 * one made to follow another is published first (`atOnce` false). Throws
 * when it cannot be sealed.
 */
export async function addSigningKey(createdBy: string, now: Date, atOnce = true): Promise<string> {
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
    ...newKeyTimes(now, atOnce),
  });
  return kid;
}

/** Who a key made by the rotation is recorded as made by. */
export const ROTATION = 'system:key-rotation';

/**
 * Turn the keys over where it is time: expired ones go, and a key is
 * made when there is none to sign or the last is near its end. One
 * process at a time; another that finds it running leaves it to it.
 */
export async function rotateSigningKeys(now: Date = new Date()): Promise<void> {
  const store = getDataStore();
  await store.advisoryLocks.withTryLock('message-service', 'signing-keys', async () => {
    await store.messageSigningKeys.removeExpired(now);
    const due = keyDue(await store.messageSigningKeys.list(), now);
    if (due !== 'none') await addSigningKey(ROTATION, now, due === 'first');
  });
}

export type KeyRemoval = 'removed' | 'missing' | 'signs';

/** Take a key out of the key set. The key that signs stays: make a new one first. */
export async function removeSigningKey(kid: string, now: Date = new Date()): Promise<KeyRemoval> {
  if (signingKey(await unexpired(now), now)?.kid === kid) return 'signs';
  return (await getDataStore().messageSigningKeys.remove(kid)) ? 'removed' : 'missing';
}

export interface Signer {
  kid: string;
  key: CryptoKey;
}

/**
 * The key that signs, opened, after turning the keys over where it is
 * time; null when it cannot be opened.
 */
export async function currentSigner(now: Date = new Date()): Promise<Signer | null> {
  await rotateSigningKeys(now);
  const signer = signingKey(await unexpired(now), now);
  if (!signer) return null;
  const keyring = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyring.ok) return null;
  const pem = decryptBoundValue(signer.sealedPrivateKey, keyring.val, aad(signer.kid));
  if (!pem.ok) return null;
  return { kid: signer.kid, key: await importPKCS8(pem.val, SIGNING_ALGORITHM) };
}
