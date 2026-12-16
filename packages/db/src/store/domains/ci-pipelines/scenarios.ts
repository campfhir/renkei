import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { ANN, SPACE, at, spaceRow } from '../chats/fixtures';
import type { CiPipelineRecord } from './types';

const spec = {
  checks: [{ block: 'go-test-build', version: 3, inputs: {} }],
  environments: [{ name: 'production', branch: 'main', steps: [] }],
};
const devSpec = { checks: [], environments: [{ name: 'dev', branch: 'develop', steps: [] }] };
const fixture = {
  spaces: [
    spaceRow({ id: SPACE.annCode, owner_subject: ANN, name: 'sync-worker', kind: 'code' }),
    spaceRow({ id: SPACE.annChat, owner_subject: ANN, name: 'notes', kind: 'code' }),
  ],
  ci_pipelines: [
    {
      space_id: SPACE.annCode,
      branch: 'main',
      host: 'github',
      spec,
      written_text: '# Built in Renkei\nname: Pipeline\n',
      written_at: at(30),
      pull_request_url: 'https://github.com/acme/sync-worker/pull/7',
      repo_key: 'acme/sync-worker',
      updated_by: 'ann',
      created_at: at(10),
      updated_at: at(20),
    },
    {
      space_id: SPACE.annCode,
      branch: 'develop',
      host: 'github',
      spec: devSpec,
      written_text: null,
      written_at: null,
      pull_request_url: null,
      repo_key: 'acme/sync-worker',
      updated_by: 'ann',
      created_at: at(11),
      updated_at: at(21),
    },
  ],
};
/** why: the database picks the instants, so they are left out of what is compared. */
const kept = (record: CiPipelineRecord | null) =>
  record && {
    branch: record.branch,
    host: record.host,
    spec: record.spec,
    writtenText: record.writtenText,
    pullRequestUrl: record.pullRequestUrl,
    repoKey: record.repoKey,
    updatedBy: record.updatedBy,
  };

export const ciPipelineScenarios: Scenario<DataStore>[] = [
  {
    method: 'ciPipelines.listForSpace',
    name: 'a space’s pipelines, by branch',
    fixture,
    run: async (store) => {
      await store.ciPipelines.save(SPACE.annChat, 'main', {
        host: 'bitbucket',
        spec,
        updatedBy: 'ann',
      });
      return [
        (await store.ciPipelines.listForSpace(SPACE.annCode)).map(kept),
        (await store.ciPipelines.listForSpace(SPACE.annChat)).map(kept),
        await store.ciPipelines.listForSpace(SPACE.bobChat),
      ];
    },
  },
  {
    method: 'ciPipelines.findByRepoKey',
    name: 'by host and repository, the last saved first',
    fixture,
    run: async (store) => [
      (await store.ciPipelines.findByRepoKey('github', 'acme/sync-worker')).map((r) => [
        r.spaceId,
        r.branch,
      ]),
      await store.ciPipelines.findByRepoKey('bitbucket', 'acme/sync-worker'),
      await store.ciPipelines.findByRepoKey('github', 'acme/other'),
    ],
  },
  {
    method: 'ciPipelines.setRepoKey',
    name: 'records the repository on each of the space’s pipelines, and refuses a space with none',
    fixture,
    run: async (store) => [
      await store.ciPipelines.setRepoKey(SPACE.annCode, '8f2c1a9e-0000-4000-8000-00000000abcd'),
      await store.ciPipelines.setRepoKey(SPACE.annChat, 'x'),
      (await store.ciPipelines.listForSpace(SPACE.annCode)).map((r) => r.repoKey),
    ],
  },
  {
    method: 'ciPipelines.get',
    name: 'a branch’s, and none for another branch or space',
    fixture,
    run: async (store) => [
      await store.ciPipelines.get(SPACE.annCode, 'main'),
      await store.ciPipelines.get(SPACE.annCode, 'release'),
      await store.ciPipelines.get(SPACE.annChat, 'main'),
    ],
  },
  {
    method: 'ciPipelines.save',
    name: 'a new one, and a replaced spec that keeps what was written and leaves the other branch',
    fixture,
    run: async (store) => {
      await store.ciPipelines.save(SPACE.annChat, 'main', {
        host: 'bitbucket',
        spec,
        updatedBy: 'ann',
      });
      await store.ciPipelines.save(SPACE.annCode, 'main', {
        host: 'github',
        spec: { checks: [], environments: [] },
        updatedBy: 'bob',
      });
      return [
        kept(await store.ciPipelines.get(SPACE.annChat, 'main')),
        (await store.ciPipelines.listForSpace(SPACE.annCode)).map(kept),
      ];
    },
  },
  {
    method: 'ciPipelines.markWritten',
    name: 'records the file on its branch, and refuses a branch with no pipeline',
    fixture,
    run: async (store) => [
      await store.ciPipelines.markWritten(SPACE.annCode, 'main', {
        text: 'name: Pipeline\n',
        pullRequestUrl: 'https://github.com/acme/sync-worker/pull/8',
      }),
      await store.ciPipelines.markWritten(SPACE.annCode, 'release', {
        text: 'x',
        pullRequestUrl: null,
      }),
      (await store.ciPipelines.listForSpace(SPACE.annCode)).map(kept),
      (await store.ciPipelines.get(SPACE.annCode, 'main'))?.writtenAt instanceof Date,
    ],
  },
];
