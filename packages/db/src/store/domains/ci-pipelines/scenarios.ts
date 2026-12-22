import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { at } from '../chats/fixtures';
import { REPO, repositories } from '../ci-repositories/fixtures';
import type { CiPipelineRecord } from './types';

const spec = {
  checks: [{ block: 'go-test-build', version: 3, inputs: {} }],
  environments: [{ name: 'production', branch: 'main', steps: [] }],
};
const devSpec = { checks: [], environments: [{ name: 'dev', branch: 'develop', steps: [] }] };
const fixture = {
  ci_repositories: repositories,
  ci_pipelines: [
    {
      repository_id: REPO.portal,
      branch: 'main',
      host: 'github',
      spec,
      written_text: '# Built in Renkei\nname: Pipeline\n',
      written_at: at(30),
      pull_request_url: 'https://github.com/acme/sync-worker/pull/7',
      updated_by: 'ann',
      created_at: at(10),
      updated_at: at(20),
    },
    {
      repository_id: REPO.portal,
      branch: 'develop',
      host: 'github',
      spec: devSpec,
      written_text: null,
      written_at: null,
      pull_request_url: null,
      updated_by: 'ann',
      created_at: at(11),
      updated_at: at(21),
    },
  ],
};
/** What a save leaves, without the instants the database picks. */
const kept = (record: CiPipelineRecord | null) =>
  record && {
    branch: record.branch,
    host: record.host,
    spec: record.spec,
    writtenText: record.writtenText,
    pullRequestUrl: record.pullRequestUrl,
    updatedBy: record.updatedBy,
  };

export const ciPipelineScenarios: Scenario<DataStore>[] = [
  {
    method: 'ciPipelines.listForRepository',
    name: 'a repository’s pipelines, by branch',
    fixture,
    run: async (store) => {
      await store.ciPipelines.save(REPO.intake, 'main', {
        host: 'bitbucket',
        spec,
        updatedBy: 'ann',
      });
      return [
        (await store.ciPipelines.listForRepository(REPO.portal)).map(kept),
        (await store.ciPipelines.listForRepository(REPO.intake)).map(kept),
        await store.ciPipelines.listForRepository(REPO.other),
      ];
    },
  },
  {
    method: 'ciPipelines.get',
    name: 'a branch’s, and none for another branch or repository',
    fixture,
    run: async (store) => [
      await store.ciPipelines.get(REPO.portal, 'main'),
      await store.ciPipelines.get(REPO.portal, 'release'),
      await store.ciPipelines.get(REPO.intake, 'main'),
    ],
  },
  {
    method: 'ciPipelines.save',
    name: 'a new one, and a replaced spec that keeps what was written and leaves the other branch',
    fixture,
    run: async (store) => {
      await store.ciPipelines.save(REPO.intake, 'main', {
        host: 'bitbucket',
        spec,
        updatedBy: 'ann',
      });
      await store.ciPipelines.save(REPO.portal, 'main', {
        host: 'github',
        spec: { checks: [], environments: [] },
        updatedBy: 'bob',
      });
      return [
        kept(await store.ciPipelines.get(REPO.intake, 'main')),
        (await store.ciPipelines.listForRepository(REPO.portal)).map(kept),
      ];
    },
  },
  {
    method: 'ciPipelines.markWritten',
    name: 'records the file on its branch, and refuses a branch with no pipeline',
    fixture,
    run: async (store) => [
      await store.ciPipelines.markWritten(REPO.portal, 'main', {
        text: 'name: Pipeline\n',
        pullRequestUrl: 'https://github.com/acme/sync-worker/pull/8',
      }),
      await store.ciPipelines.markWritten(REPO.portal, 'release', {
        text: 'x',
        pullRequestUrl: null,
      }),
      (await store.ciPipelines.listForRepository(REPO.portal)).map(kept),
      (await store.ciPipelines.get(REPO.portal, 'main'))?.writtenAt instanceof Date,
    ],
  },
];
