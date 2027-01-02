import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const fixture = {
  sign_in_providers: [
    {
      provider: 'organization',
      issuer: 'https://idp.example.test',
      client_id: 'renkei',
      client_secret: 'sealed-1',
      groups_claim: 'groups',
    },
  ],
};

const input = (groupsClaim: string | null = null) => ({
  issuer: 'https://other.example.test',
  clientId: 'renkei-2',
  clientSecret: 'sealed-2',
  groupsClaim,
});

export const oidcConfigScenarios: Scenario<DataStore>[] = [
  {
    method: 'oidcConfig.get',
    name: 'the configured row',
    fixture,
    run: async (store) => store.oidcConfig.get(),
  },
  {
    method: 'oidcConfig.get',
    name: 'nothing configured',
    run: async (store) => store.oidcConfig.get(),
  },
  {
    method: 'oidcConfig.createIfAbsent',
    name: 'first write wins',
    run: async (store) => [
      await store.oidcConfig.createIfAbsent(input('groups')),
      await store.oidcConfig.createIfAbsent(input('other')),
      await store.oidcConfig.get(),
    ],
  },
  {
    method: 'oidcConfig.save',
    name: 'inserts, then replaces fields',
    run: async (store) => {
      await store.oidcConfig.save(input());
      const first = await store.oidcConfig.get();
      await store.oidcConfig.save({ ...input('groups'), issuer: 'https://x.example.test' });
      const second = await store.oidcConfig.get();
      await store.oidcConfig.save({ ...input(), clientSecret: 'sealed-3' });
      return [first, second, await store.oidcConfig.get()];
    },
  },
  {
    method: 'oidcConfig.updateClaims',
    name: 'replaces the groups claim only',
    fixture,
    run: async (store) => [
      await store.oidcConfig.updateClaims({ groupsClaim: 'grp' }),
      await store.oidcConfig.get(),
    ],
  },
  {
    method: 'oidcConfig.updateClaims',
    name: 'nothing to update',
    run: async (store) => store.oidcConfig.updateClaims({ groupsClaim: null }),
  },
];
