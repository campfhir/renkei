import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { at } from '../chats/fixtures';
import { REPO, repositories } from '../ci-repositories/fixtures';
import type { CiEnvironmentRecord } from './types';

const fixture = {
  ci_repositories: repositories,
  ci_environments: [
    {
      repository_id: REPO.portal,
      position: 1,
      name: 'dev',
      production: false,
      branches: ['develop', 'feature/intake'],
      updated_by: 'ann',
      created_at: at(10),
      updated_at: at(20),
    },
    {
      repository_id: REPO.portal,
      position: 0,
      name: 'production',
      production: true,
      branches: ['main'],
      updated_by: 'ann',
      created_at: at(10),
      updated_at: at(20),
    },
  ],
};
/** A row without the instant the database picks on a write. */
const kept = (record: CiEnvironmentRecord) => ({
  repositoryId: record.repositoryId,
  name: record.name,
  production: record.production,
  branches: record.branches,
  updatedBy: record.updatedBy,
});

export const ciEnvironmentScenarios: Scenario<DataStore>[] = [
  {
    method: 'ciEnvironments.list',
    name: 'a repository’s environments in their order, and none for another',
    fixture,
    run: async (store) => [
      await store.ciEnvironments.list(REPO.portal),
      await store.ciEnvironments.list(REPO.intake),
    ],
  },
  {
    method: 'ciEnvironments.replace',
    name: 'the whole list is replaced, in the order given, and can be emptied',
    fixture,
    run: async (store) => {
      await store.ciEnvironments.replace(
        REPO.portal,
        [
          { name: 'staging', production: false, branches: [] },
          { name: 'live', production: true, branches: ['release'] },
        ],
        'bob'
      );
      await store.ciEnvironments.replace(
        REPO.intake,
        [{ name: 'production', production: true, branches: ['main'] }],
        'ann'
      );
      const replaced = (await store.ciEnvironments.list(REPO.portal)).map(kept);
      const added = (await store.ciEnvironments.list(REPO.intake)).map(kept);
      await store.ciEnvironments.replace(REPO.intake, [], 'ann');
      return [replaced, added, await store.ciEnvironments.list(REPO.intake)];
    },
  },
];
