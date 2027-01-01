import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const stored = {
  message_signing_keys: [
    {
      kid: 'older',
      public_jwk: { kty: 'RSA', kid: 'older', n: 'n-1', e: 'AQAB' },
      sealed_private_key: 'sealed-older',
      created_by: 'ada',
      created_at: new Date('2026-01-01T00:00:00Z'),
      signs_from: new Date('2026-01-01T00:00:00Z'),
      expires_at: new Date('2026-04-01T00:00:00Z'),
    },
    {
      kid: 'newer',
      public_jwk: { kty: 'RSA', kid: 'newer', n: 'n-2', e: 'AQAB' },
      sealed_private_key: 'sealed-newer',
      created_by: 'grace',
      created_at: new Date('2026-02-01T00:00:00Z'),
      signs_from: new Date('2026-02-02T00:00:00Z'),
      expires_at: new Date('2026-05-01T00:00:00Z'),
    },
  ],
};

export const messageSigningKeyScenarios: Scenario<DataStore>[] = [
  {
    method: 'messageSigningKeys.list',
    name: 'the newest first',
    fixture: stored,
    run: async (store) => store.messageSigningKeys.list(),
  },
  {
    method: 'messageSigningKeys.list',
    name: 'none on a fresh deployment',
    run: async (store) => store.messageSigningKeys.list(),
  },
  {
    method: 'messageSigningKeys.add',
    name: 'a new key goes ahead of the ones before it',
    fixture: stored,
    run: async (store) => {
      await store.messageSigningKeys.add({
        kid: 'newest',
        publicJwk: { kty: 'RSA', kid: 'newest', n: 'n-3', e: 'AQAB' },
        sealedPrivateKey: 'sealed-newest',
        createdBy: 'ada',
        createdAt: new Date('2026-03-01T00:00:00Z'),
        signsFrom: new Date('2026-03-02T00:00:00Z'),
        expiresAt: new Date('2026-06-01T00:00:00Z'),
      });
      return (await store.messageSigningKeys.list()).map((key) => key.kid);
    },
  },
  {
    method: 'messageSigningKeys.remove',
    name: 'takes one key away and says whether there was one',
    fixture: stored,
    run: async (store) => [
      await store.messageSigningKeys.remove('older'),
      await store.messageSigningKeys.remove('older'),
      (await store.messageSigningKeys.list()).map((key) => key.kid),
    ],
  },
  {
    method: 'messageSigningKeys.removeExpired',
    name: 'a key goes at the moment it expires, and not before',
    fixture: stored,
    run: async (store) => [
      await store.messageSigningKeys.removeExpired(new Date('2026-03-31T23:59:59Z')),
      await store.messageSigningKeys.removeExpired(new Date('2026-04-01T00:00:00Z')),
      (await store.messageSigningKeys.list()).map((key) => key.kid),
    ],
  },
];
