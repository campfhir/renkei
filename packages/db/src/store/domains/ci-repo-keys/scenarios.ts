import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { ANN, SPACE, at, spaceRow } from '../chats/fixtures';

const fixture = {
  spaces: [
    spaceRow({ id: SPACE.annCode, owner_subject: ANN, name: 'sync-worker', kind: 'code' }),
    spaceRow({ id: SPACE.annChat, owner_subject: ANN, name: 'notes', kind: 'code' }),
    spaceRow({ id: SPACE.bobChat, owner_subject: ANN, name: 'other', kind: 'code' }),
  ],
  ci_repo_keys: [
    {
      space_id: SPACE.annCode,
      host: 'github',
      repo_key: 'acme/sync-worker',
      created_at: at(10),
      updated_at: at(20),
    },
    {
      space_id: SPACE.annChat,
      host: 'github',
      repo_key: 'acme/sync-worker',
      created_at: at(11),
      updated_at: at(30),
    },
  ],
};

export const ciRepoKeyScenarios: Scenario<DataStore>[] = [
  {
    method: 'ciRepoKeys.spacesFor',
    name: 'the spaces of a host’s repository, the last recorded first, and none for another',
    fixture,
    run: async (store) => [
      await store.ciRepoKeys.spacesFor('github', 'acme/sync-worker'),
      await store.ciRepoKeys.spacesFor('bitbucket', 'acme/sync-worker'),
      await store.ciRepoKeys.spacesFor('github', 'acme/elsewhere'),
    ],
  },
  {
    method: 'ciRepoKeys.set',
    name: 'records a space’s key, and replaces the one it had',
    fixture,
    run: async (store) => {
      await store.ciRepoKeys.set(
        SPACE.bobChat,
        'bitbucket',
        '8f2c1a9e-0000-4000-8000-00000000abcd'
      );
      await store.ciRepoKeys.set(SPACE.annCode, 'github', 'acme/renamed');
      return [
        await store.ciRepoKeys.spacesFor('bitbucket', '8f2c1a9e-0000-4000-8000-00000000abcd'),
        await store.ciRepoKeys.spacesFor('github', 'acme/renamed'),
        await store.ciRepoKeys.spacesFor('github', 'acme/sync-worker'),
      ];
    },
  },
];
