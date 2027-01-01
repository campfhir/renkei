/**
 * An id_token's signature, checked against the keys its provider
 * publishes (jose). The claims the signature covers are then held to this
 * sign-in by `verifyIdTokenClaims` (lib/oidc-id-token.ts): the signature
 * says who wrote the token, the claims say it was written for us, now.
 *
 * Only asymmetric algorithms: a token "signed" with the client secret, or
 * with none, is refused whatever its header asks for.
 */

import { createLocalJWKSet, errors, jwtVerify, type JSONWebKeySet } from 'jose';
import { isRecord } from '@renkei/guards';
import { safeFetch } from '@/lib/safe-fetch';

const ALGORITHMS = [
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
];

/** The same allowance `verifyIdTokenClaims` gives a clock that runs a little off. */
const CLOCK_TOLERANCE_SECONDS = 60;

/** How long a provider's keys are kept before they are asked for again. */
const KEYS_TTL_MS = 10 * 60 * 1000;

export type FetchKeys = (jwksUri: string) => Promise<JSONWebKeySet>;

function isKeySet(value: unknown): value is JSONWebKeySet {
  return isRecord(value) && Array.isArray(value.keys);
}

async function fetchKeys(jwksUri: string): Promise<JSONWebKeySet> {
  const response = await safeFetch(jwksUri);
  if (!response.ok) throw new Error(`the provider's keys answered ${response.status}`);
  const body: unknown = await response.json().catch(() => null);
  if (!isKeySet(body)) throw new Error("the provider's keys are not a key set");
  return body;
}

const kept = new Map<string, { keys: JSONWebKeySet; at: number }>();

/** Forget every provider's keys (tests). */
export function forgetSigningKeys(): void {
  kept.clear();
}

export type VerifiedIdToken =
  { ok: true; claims: Record<string, unknown> } | { ok: false; reason: string };

/**
 * The token's claims when one of the provider's keys signed it. A token
 * signed by a key the kept set does not hold has the keys fetched once
 * more before it is refused: providers rotate them.
 */
export async function verifiedIdToken(
  idToken: string,
  jwksUri: string,
  options: { fetch?: FetchKeys; now?: number } = {}
): Promise<VerifiedIdToken> {
  const fetch = options.fetch ?? fetchKeys;
  const now = options.now ?? Date.now();

  const verify = async (keys: JSONWebKeySet) => {
    const { payload } = await jwtVerify(idToken, createLocalJWKSet(keys), {
      algorithms: ALGORITHMS,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
      currentDate: new Date(now),
    });
    return { ...payload };
  };

  try {
    const held = kept.get(jwksUri);
    if (held && now - held.at < KEYS_TTL_MS) {
      try {
        return { ok: true, claims: await verify(held.keys) };
      } catch (error) {
        if (!(error instanceof errors.JWKSNoMatchingKey)) throw error;
      }
    }
    const keys = await fetch(jwksUri);
    kept.set(jwksUri, { keys, at: now });
    return { ok: true, claims: await verify(keys) };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
