import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));

const fixture = {
  sign_in_providers: [
    {
      provider: 'organization',
      client_id: 'org-client',
      client_secret: 'sealed-org',
      issuer: 'https://idp.example.test',
      created_at: at(2),
      updated_at: at(2),
    },
    {
      provider: 'google',
      client_id: 'google-client',
      client_secret: 'sealed-google',
      enabled: true,
      created_at: at(0),
      updated_at: at(0),
    },
    {
      provider: 'github',
      client_id: 'github-client',
      client_secret: 'sealed-github',
      enabled: false,
      created_at: at(1),
      updated_at: at(1),
    },
  ],
};

export const signInProviderScenarios: Scenario<DataStore>[] = [
  {
    method: 'signInProviders.list',
    name: "every registration, the organization's own first",
    fixture,
    run: async (store) => store.signInProviders.list(),
  },
  {
    method: 'signInProviders.get',
    name: 'one registration, and one that is not there',
    fixture,
    run: async (store) => [
      await store.signInProviders.get('github'),
      await store.signInProviders.get('microsoft'),
    ],
  },
  {
    method: 'signInProviders.save',
    name: "a first save needs a secret; a later one may keep it; the organization's own is left alone",
    fixture,
    run: async (store) => [
      await store.signInProviders.save({
        provider: 'microsoft',
        clientId: 'ms-client',
        enabled: true,
        at: at(10),
      }),
      await store.signInProviders.save({
        provider: 'microsoft',
        clientId: 'ms-client',
        clientSecret: 'sealed-ms',
        enabled: true,
        at: at(11),
      }),
      await store.signInProviders.save({
        provider: 'google',
        clientId: 'google-client-2',
        enabled: false,
        at: at(12),
      }),
      await store.signInProviders.save({
        provider: 'github',
        clientId: 'github-client',
        clientSecret: 'sealed-github-2',
        enabled: true,
        at: at(13),
      }),
      await store.signInProviders.save({
        provider: 'organization',
        clientId: 'taken-over',
        clientSecret: 'sealed-other',
        enabled: false,
        at: at(14),
      }),
      await store.signInProviders.list(),
    ],
  },
  {
    method: 'signInProviders.remove',
    name: "forgets one, once; never the organization's own",
    fixture,
    run: async (store) => [
      await store.signInProviders.remove('github'),
      await store.signInProviders.remove('github'),
      await store.signInProviders.remove('organization'),
      (await store.signInProviders.list()).map((row) => row.provider),
    ],
  },
];
