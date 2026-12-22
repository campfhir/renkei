/**
 * The code_ci_* tools on a test database: the published blocks read as a
 * list with their secrets marked; a proposed pipeline saved to the
 * builder for its branch, or sent back with what to fix; and a block
 * drafted for the catalogue by an operator only, never published.
 */

jest.mock('@/lib/chat/spaces', () => ({ getSpaceRow: jest.fn() }));
jest.mock('@/lib/ci/environments', () => ({ spaceEnvironments: jest.fn() }));
jest.mock('@/lib/ci/pipeline-builder', () => ({
  ...jest.requireActual('@/lib/ci/pipeline-builder'),
  builderTargets: jest.fn(async () => []),
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { seenRepository } from '@/lib/ci/repository-fixture';
import { resourceCipher } from '@/lib/chat/content-crypto';
import { errorResult, type LocalToolContext } from '@/lib/chat/local-tools';
import { ROLE_OPERATOR } from '@/lib/access';
import { createBlock, listBlocks, parseBlockPayload, publishBlock } from '@/lib/ci/blocks';
import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { ciTools, type CiToolDeps } from './ci-tools';

const spaces = jest.requireMock<{ getSpaceRow: jest.Mock }>('@/lib/chat/spaces');
const environments = jest.requireMock<{ spaceEnvironments: jest.Mock }>('@/lib/ci/environments');

let SPACE = '';
let REPOSITORY = '';
const context = (extra: Partial<LocalToolContext> = {}): LocalToolContext => ({
  subject: 'ann',
  roles: [],
  chatId: 'chat-1',
  cipher: resourceCipher({ id: '00000000-0000-4000-8000-00000000c1fe', key: Buffer.alloc(32, 7) }),
  spaceId: SPACE,
  readOnly: false,
  ...extra,
});

/** What code_pipeline_write put in the checkout, by path. */
const checkout = new Map<string, string>();
type WriteFile = NonNullable<CiToolDeps['writeFile']>;
const writeFile = jest.fn<ReturnType<WriteFile>, Parameters<WriteFile>>(async (path, content) => {
  checkout.set(path, content);
  return { ok: true, said: '\n(diff)' };
});

const tool = (name: string) => {
  const found = ciTools({
    repoProvider: 'github',
    repoFullName: 'acme/site',
    origin: 'https://r.example',
    writeFile,
  }).find((entry) => entry.def.name === name);
  if (!found) throw new Error(name);
  return found;
};
const text = (result: { content: Array<{ text?: string }> }) => result.content[0]?.text ?? '';

async function publish(key: string, kind: string, definition: Record<string, unknown>) {
  const parsed = parseBlockPayload({ key, name: key, kind, definition }, { create: true });
  if ('error' in parsed) throw new Error(parsed.error);
  const created = await createBlock(parsed, 'ada@example.com');
  if (!created.ok) throw new Error('taken');
  await publishBlock(created.id, 'ada@example.com');
}

const hosted = {
  runsOn: { type: 'hosted', image: 'node:22' },
  inputs: [],
  consumes: [],
  produces: [],
  caches: [],
};

useTestDataStore();

beforeEach(async () => {
  jest.clearAllMocks();
  checkout.clear();
  // The code space a pipeline is saved under.
  SPACE = await getDataStore().spaces.create({
    ownerSubject: 'ann',
    name: 'Site',
    description: null,
    toolConfig: null,
    repo: { provider: 'github', fullName: 'acme/site', branch: 'main' },
  });
  // Ann was seen to read the repository, so her space shows what it keeps.
  REPOSITORY = (await seenRepository('github', 'acme/site', 'ann')).id;
  spaces.getSpaceRow.mockResolvedValue({
    id: SPACE,
    ownerSubject: 'ann',
    name: 'Site',
    kind: 'code',
    repo: { provider: 'github', fullName: 'acme/site', branch: 'main' },
  });
  environments.spaceEnvironments.mockResolvedValue([
    { name: 'production', production: true, branches: ['main'] },
  ]);
  // Keys of their own: the starter blocks the migrations publish (node-test and
  // the rest) are in the catalogue too.
  await publish('unit-test', 'check', { ...hosted, variables: [], commands: 'npm test' });
  await publish('npm-publish', 'deploy', {
    ...hosted,
    variables: [
      { name: 'NPM_TOKEN', secured: true },
      { name: 'REGISTRY', secured: false },
    ],
    commands: 'npm publish',
  });
});

describe('code_ci_blocks', () => {
  it('lists the published blocks with what they read, secrets marked', async () => {
    const listed = text(await tool('code_ci_blocks').execute({}, context()));
    expect(listed).toContain('unit-test v1 — unit-test [check, runs on image node:22]');
    expect(listed).toContain('Reads: NPM_TOKEN (secret), REGISTRY');
  });

  it('shows one block in full, and says when there is none of that key', async () => {
    expect(text(await tool('code_ci_blocks').execute({ key: 'npm-publish' }, context()))).toContain(
      '"commands": "npm publish"'
    );
    expect((await tool('code_ci_blocks').execute({ key: 'nope' }, context())).isError).toBe(true);
  });
});

describe('code_pipeline_propose', () => {
  it('saves the branch’s pipeline to the builder and names the secrets it reads', async () => {
    const result = await tool('code_pipeline_propose').execute(
      {
        branch: 'main',
        summary: 'Test every pull request; publish on merge.',
        checks: [{ block: 'unit-test', version: 1, inputs: {} }],
        steps: [{ block: 'npm-publish', version: 1, inputs: {} }],
      },
      context()
    );
    expect(result.isError).toBe(false);
    expect(text(result)).toContain('It reads these secrets: NPM_TOKEN.');
    expect(text(result)).toContain('https://r.example/code/');
    const saved = await getDataStore().ciPipelines.get(REPOSITORY, 'main');
    expect(saved?.spec).toMatchObject({
      checks: [{ block: 'unit-test', version: 1 }],
      environments: [{ name: 'production', branch: 'main', steps: [{ block: 'npm-publish' }] }],
    });
  });

  it('sends a pipeline that does not read back with what to fix, saving nothing', async () => {
    const result = await tool('code_pipeline_propose').execute(
      {
        branch: 'main',
        checks: [{ block: 'npm-publish', version: 1, inputs: {} }],
        steps: [{ block: 'ghost', version: 1, inputs: {} }],
      },
      context()
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('nothing deploys on a pull request');
    expect(text(result)).toContain('there is no block ghost');
    expect(await getDataStore().ciPipelines.get(REPOSITORY, 'main')).toBeNull();
  });

  it('says how its host takes several deploy steps for one branch', () => {
    const described = (repoProvider: string) =>
      ciTools({ repoProvider, repoFullName: 'acme/site', origin: 'https://r.example' }).find(
        (entry) => entry.def.name === 'code_pipeline_propose'
      )?.def.description ?? '';
    // Bitbucket: one stage, which the builder writes; never a deploy block made a plain step.
    expect(described(ATLASSIAN_BITBUCKET)).toContain('in one stage that names it');
    expect(described(ATLASSIAN_BITBUCKET)).toContain('Never make a deploy block a plain step');
    // GitHub has no stages: each deploy is a job naming the environment.
    expect(described(GITHUB)).toContain('each is a job of its own that names the environment');
    expect(described(GITHUB)).not.toContain('stage');
  });

  it('refuses a branch with no environment', async () => {
    const result = await tool('code_pipeline_propose').execute(
      { branch: 'feature', checks: [], steps: [] },
      context()
    );
    expect(text(result)).toContain('not assigned to an environment');
  });
});

describe('code_pipeline_write', () => {
  const propose = () =>
    tool('code_pipeline_propose').execute(
      {
        branch: 'main',
        checks: [{ block: 'unit-test', version: 1, inputs: {} }],
        steps: [{ block: 'npm-publish', version: 1, inputs: {} }],
      },
      context()
    );

  it('writes the saved pipeline’s file into the checkout, uncommitted, and remembers it as the builder’s', async () => {
    await propose();
    const result = await tool('code_pipeline_write').execute({ branch: 'main' }, context());
    expect(result.isError).toBe(false);
    expect(text(result)).toContain('.github/workflows/pipeline.yml in this checkout');
    expect(text(result)).toContain('not committed or pushed');
    const file = checkout.get('.github/workflows/pipeline.yml') ?? '';
    expect(file).toMatch(/^# Built in Renkei/);
    expect(file).toContain('npm publish');
    // The deploy step reports to this Renkei, as the page's pull request has it.
    expect(file).toContain('https://r.example/api/deployments/report');
    const saved = await getDataStore().ciPipelines.get(REPOSITORY, 'main');
    expect(saved?.writtenText).toBe(file);
  });

  it('keeps the pull request the page opened for the branch', async () => {
    await propose();
    await getDataStore().ciPipelines.markWritten(REPOSITORY, 'main', {
      text: 'old',
      pullRequestUrl: 'https://github.com/acme/site/pull/6',
    });
    await tool('code_pipeline_write').execute({ branch: 'main' }, context());
    const saved = await getDataStore().ciPipelines.get(REPOSITORY, 'main');
    expect(saved?.pullRequestUrl).toBe('https://github.com/acme/site/pull/6');
    expect(saved?.writtenText).not.toBe('old');
  });

  it('writes nothing for a branch with no saved pipeline', async () => {
    const result = await tool('code_pipeline_write').execute({ branch: 'main' }, context());
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('no pipeline saved for main');
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('writes nothing when the file cannot be written yet, and says why', async () => {
    await getDataStore().ciPipelines.save(REPOSITORY, 'main', {
      host: 'github',
      spec: {
        checks: [{ block: 'ghost', version: 1, inputs: {} }],
        environments: [{ name: 'production', branch: 'main', steps: [] }],
      },
      updatedBy: 'ann',
    });
    const result = await tool('code_pipeline_write').execute({ branch: 'main' }, context());
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('no block ghost v1');
    expect(writeFile).not.toHaveBeenCalled();
    expect((await getDataStore().ciPipelines.get(REPOSITORY, 'main'))?.writtenText).toBeNull();
  });

  it('records nothing when the checkout refuses the write', async () => {
    await propose();
    writeFile.mockResolvedValueOnce({
      ok: false,
      result: errorResult('The sandbox is away.'),
    });
    const result = await tool('code_pipeline_write').execute({ branch: 'main' }, context());
    expect(text(result)).toBe('The sandbox is away.');
    expect((await getDataStore().ciPipelines.get(REPOSITORY, 'main'))?.writtenText).toBeNull();
  });

  it('is not offered where there is no checkout to write to', () => {
    const names = ciTools({
      repoProvider: 'github',
      repoFullName: 'acme/site',
      origin: 'https://r.example',
    }).map((entry) => entry.def.name);
    expect(names).not.toContain('code_pipeline_write');
  });
});

describe('code_ci_block_draft', () => {
  const block = {
    key: 'go-test',
    name: 'Go tests',
    description: 'Runs go test.',
    definition: {
      kind: 'check',
      ...hosted,
      runsOn: { type: 'hosted', image: 'golang:1.23' },
      variables: [],
      commands: 'go test ./...',
    },
  };

  it('is for operators only', async () => {
    const result = await tool('code_ci_block_draft').execute(block, context());
    expect(text(result)).toContain('Only an operator');
  });

  it('saves the block as a draft, unpublished', async () => {
    const result = await tool('code_ci_block_draft').execute(
      block,
      context({ roles: [ROLE_OPERATOR] })
    );
    expect(result.isError).toBe(false);
    expect((await listBlocks()).find((entry) => entry.key === 'go-test')).toMatchObject({
      latestVersion: 0,
      hasDraft: true,
    });
  });

  it('refuses a key the catalogue already has', async () => {
    const result = await tool('code_ci_block_draft').execute(
      { ...block, key: 'unit-test' },
      context({ roles: [ROLE_OPERATOR] })
    );
    expect(text(result)).toContain('choose another key');
  });
});
