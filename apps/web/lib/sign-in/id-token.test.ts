/**
 * @jest-environment node
 */
import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet } from 'jose';
import { forgetSigningKeys, verifiedIdToken } from './id-token';

const JWKS = 'https://idp.example.test/keys';
const NOW = Date.UTC(2026, 0, 1);

async function keyPair(kid: string) {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  return { kid, privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg: 'RS256' } };
}

type Pair = Awaited<ReturnType<typeof keyPair>>;

function token(pair: Pair, expiresInSeconds = 600) {
  return new SignJWT({ sub: 'ann', nonce: 'n-1' })
    .setProtectedHeader({ alg: 'RS256', kid: pair.kid })
    .setIssuedAt(NOW / 1000)
    .setExpirationTime(NOW / 1000 + expiresInSeconds)
    .sign(pair.privateKey);
}

function published(...pairs: Pair[]) {
  const asked: string[] = [];
  const set: JSONWebKeySet = { keys: pairs.map((pair) => pair.jwk) };
  return {
    asked,
    fetch: async (uri: string) => {
      asked.push(uri);
      return set;
    },
  };
}

describe('an id_token is believed only when its provider signed it', () => {
  beforeEach(() => forgetSigningKeys());

  it("gives the claims of a token one of the provider's keys signed", async () => {
    const pair = await keyPair('k1');
    const keys = published(pair);
    const result = await verifiedIdToken(await token(pair), JWKS, { fetch: keys.fetch, now: NOW });
    expect(result).toMatchObject({ ok: true, claims: { sub: 'ann', nonce: 'n-1' } });
  });

  it('refuses a token somebody else signed, though it names the same key', async () => {
    const real = await keyPair('k1');
    const forger = await keyPair('k1');
    const keys = published(real);
    const result = await verifiedIdToken(await token(forger), JWKS, {
      fetch: keys.fetch,
      now: NOW,
    });
    expect(result.ok).toBe(false);
  });

  it('refuses a token with no signature at all', async () => {
    const pair = await keyPair('k1');
    const keys = published(pair);
    const body = Buffer.from(JSON.stringify({ sub: 'ann' })).toString('base64url');
    const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url');
    const result = await verifiedIdToken(`${header}.${body}.`, JWKS, {
      fetch: keys.fetch,
      now: NOW,
    });
    expect(result.ok).toBe(false);
  });

  it('refuses a token signed with a shared secret', async () => {
    const pair = await keyPair('k1');
    const keys = published(pair);
    const forged = await new SignJWT({ sub: 'ann' })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime(NOW / 1000 + 600)
      .sign(new TextEncoder().encode('the-client-secret-the-client-secret'));
    const result = await verifiedIdToken(forged, JWKS, { fetch: keys.fetch, now: NOW });
    expect(result.ok).toBe(false);
  });

  it('refuses a token that has expired', async () => {
    const pair = await keyPair('k1');
    const keys = published(pair);
    const result = await verifiedIdToken(await token(pair, -600), JWKS, {
      fetch: keys.fetch,
      now: NOW,
    });
    expect(result.ok).toBe(false);
  });

  it('keeps the keys between sign-ins, and asks again when a new key signs', async () => {
    const first = await keyPair('k1');
    const second = await keyPair('k2');
    const before = published(first);
    await verifiedIdToken(await token(first), JWKS, { fetch: before.fetch, now: NOW });
    await verifiedIdToken(await token(first), JWKS, { fetch: before.fetch, now: NOW + 1000 });
    expect(before.asked).toHaveLength(1);

    const rotated = published(first, second);
    const result = await verifiedIdToken(await token(second), JWKS, {
      fetch: rotated.fetch,
      now: NOW + 2000,
    });
    expect(result.ok).toBe(true);
    expect(rotated.asked).toHaveLength(1);
  });

  it('says why when the keys cannot be fetched', async () => {
    const pair = await keyPair('k1');
    const result = await verifiedIdToken(await token(pair), JWKS, {
      fetch: async () => {
        throw new Error('the provider is down');
      },
      now: NOW,
    });
    expect(result).toEqual({ ok: false, reason: 'the provider is down' });
  });
});
