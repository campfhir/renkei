import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { ANN, BOB, CAT, at, uid } from '../chats/fixtures';
import { REPO, repositories } from './fixtures';
import type { CiRepositoryRecord } from './types';

const RENAMED = uid(1604);
const fixture = {
  ci_repositories: [
    ...repositories,
    // The portal under the name it had before: the host's tokens name both the same.
    {
      id: RENAMED,
      host: 'github',
      full_name: 'acme/gateway',
      repo_key: 'acme/portal',
      created_at: at(4),
      updated_at: at(40),
    },
    {
      id: uid(1605),
      host: 'bitbucket',
      full_name: 'acme/portal',
      repo_key: null,
      created_at: at(5),
      updated_at: at(5),
    },
  ],
  ci_repository_readers: [
    { repository_id: REPO.portal, subject: ANN, checked_at: at(10) },
    { repository_id: REPO.portal, subject: BOB, checked_at: at(20) },
    { repository_id: REPO.intake, subject: CAT, checked_at: at(30) },
  ],
};
/** A row without the id and instants the database picks. */
const kept = (record: CiRepositoryRecord | null) =>
  record && { host: record.host, fullName: record.fullName, repoKey: record.repoKey };

export const ciRepositoryScenarios: Scenario<DataStore>[] = [
  {
    method: 'ciRepositories.get',
    name: 'by id, and none for an unknown one',
    fixture,
    run: async (store) => [
      await store.ciRepositories.get(REPO.portal),
      await store.ciRepositories.get(uid(1699)),
    ],
  },
  {
    method: 'ciRepositories.find',
    name: 'by host and name: the same name on another host is another repository',
    fixture,
    run: async (store) => [
      (await store.ciRepositories.find('github', 'acme/portal'))?.id,
      (await store.ciRepositories.find('bitbucket', 'acme/portal'))?.id,
      await store.ciRepositories.find('github', 'acme/nowhere'),
    ],
  },
  {
    method: 'ciRepositories.ensure',
    name: 'the one there is, and a new one made once',
    fixture,
    run: async (store) => {
      const known = await store.ciRepositories.ensure('github', 'acme/portal');
      const made = await store.ciRepositories.ensure('bitbucket', 'acme/billing');
      const again = await store.ciRepositories.ensure('bitbucket', 'acme/billing');
      return [known.id === REPO.portal, kept(made), made.id === again.id];
    },
  },
  {
    method: 'ciRepositories.findByRepoKey',
    name: 'the repositories a host’s tokens name so, the last changed first, and none on another host',
    fixture,
    run: async (store) => [
      (await store.ciRepositories.findByRepoKey('github', 'acme/portal')).map((r) => r.fullName),
      await store.ciRepositories.findByRepoKey('bitbucket', 'acme/portal'),
    ],
  },
  {
    method: 'ciRepositories.setRepoKey',
    name: 'records how the host names it, in place of what was recorded, and refuses an unknown one',
    fixture,
    run: async (store) => [
      await store.ciRepositories.setRepoKey(uid(1605), '8f2c1a9e-0000-4000-8000-00000000abcd'),
      await store.ciRepositories.setRepoKey(uid(1699), 'x'),
      (
        await store.ciRepositories.findByRepoKey(
          'bitbucket',
          '8f2c1a9e-0000-4000-8000-00000000abcd'
        )
      ).map(kept),
    ],
  },
  {
    method: 'ciRepositories.markReader',
    name: 'a first sighting, and a later one in place of the earlier',
    fixture,
    run: async (store) => {
      await store.ciRepositories.markReader(REPO.intake, ANN, at(50));
      await store.ciRepositories.markReader(REPO.portal, ANN, at(60));
      return [
        await store.ciRepositories.readerCheckedAt(REPO.intake, ANN),
        await store.ciRepositories.readerCheckedAt(REPO.portal, ANN),
      ];
    },
  },
  {
    method: 'ciRepositories.dropReader',
    name: 'forgets one person of one repository, and says when they were not recorded',
    fixture,
    run: async (store) => [
      await store.ciRepositories.dropReader(REPO.portal, ANN),
      await store.ciRepositories.dropReader(REPO.portal, CAT),
      await store.ciRepositories.readersAmong(REPO.portal, [ANN, BOB]),
    ],
  },
  {
    method: 'ciRepositories.readerCheckedAt',
    name: 'when a person was last seen to read it, and never for another repository',
    fixture,
    run: async (store) => [
      await store.ciRepositories.readerCheckedAt(REPO.portal, BOB),
      await store.ciRepositories.readerCheckedAt(REPO.intake, BOB),
    ],
  },
  {
    method: 'ciRepositories.readersAmong',
    name: 'which of the people asked about read it, by subject',
    fixture,
    run: async (store) => [
      await store.ciRepositories.readersAmong(REPO.portal, [CAT, BOB, ANN]),
      await store.ciRepositories.readersAmong(REPO.intake, [ANN, BOB]),
      await store.ciRepositories.readersAmong(REPO.portal, []),
    ],
  },
];
