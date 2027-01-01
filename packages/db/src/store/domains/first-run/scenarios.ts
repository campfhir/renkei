import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

export const firstRunScenarios: Scenario<DataStore>[] = [
  {
    method: 'firstRun.identityProviderConfigured',
    name: 'no provider yet',
    run: async (store) => store.firstRun.identityProviderConfigured(),
  },
  {
    method: 'firstRun.identityProviderConfigured',
    name: 'a provider is configured',
    fixture: {
      sign_in_providers: [
        {
          provider: 'organization',
          client_id: 'renkei',
          client_secret: 'enc',
          issuer: 'https://idp.example.test',
        },
      ],
    },
    run: async (store) => store.firstRun.identityProviderConfigured(),
  },
];
