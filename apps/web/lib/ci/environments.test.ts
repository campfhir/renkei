/**
 * A code space's environments on the server, on a database of the test's
 * own with the host's branch list scripted: the list a space starts with and the
 * one it keeps; saving it against the branches the remote has (asked only
 * when a branch is newly assigned); and the Environments page's data —
 * each branch with what the builder keeps for it, and what the pipelines'
 * deploy steps last reported for each environment.
 */

jest.mock('@/lib/code/repo-host-github', () => ({ githubHostAdapter: jest.fn() }));
jest.mock('@/lib/code/repo-host-bitbucket', () => ({ bitbucketHostAdapter: jest.fn() }));

import { getDataStore, type CiRepositoryRecord } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import type { SpaceEnvironment } from './environment-rules';
import { seenRepository } from './repository-fixture';
import {
  environmentChanges,
  environmentsPage,
  spaceEnvironments,
  remoteBranches,
  saveEnvironments,
} from './environments';

const github = jest.requireMock<{ githubHostAdapter: jest.Mock }>('@/lib/code/repo-host-github');
const bitbucket = jest.requireMock<{ bitbucketHostAdapter: jest.Mock }>(
  '@/lib/code/repo-host-bitbucket'
);

const caller = { subject: 'auth0|ada', origin: 'https://renkei.example' };
const space = {
  id: '00000000-0000-4000-8000-000000000e01',
  name: 'sync-worker',
  ownerSubject: caller.subject,
  repo: { provider: 'github', fullName: 'acme/sync-worker', branch: 'main' },
};
/** The space's repository, which its owner was seen to read: what the lists hang from. */
let repo: CiRepositoryRecord;

/** The host lists these branches; answers the mock so a test can count the asks. */
function remoteHas(...names: string[]): jest.Mock {
  const listBranches = jest.fn(async () => ({
    ok: true,
    branches: names.map((name) => ({ name, headSha: `${name}-sha` })),
  }));
  github.githubHostAdapter.mockReturnValue({ listBranches });
  bitbucket.bitbucketHostAdapter.mockReturnValue({ listBranches });
  return listBranches;
}

function remoteFails(error: string): void {
  const listBranches = jest.fn(async () => ({ ok: false, error }));
  github.githubHostAdapter.mockReturnValue({ listBranches });
  bitbucket.bitbucketHostAdapter.mockReturnValue({ listBranches });
}

const stored = async (list: SpaceEnvironment[]) =>
  getDataStore().ciEnvironments.replace(repo.id, list, caller.subject);

const usual: SpaceEnvironment[] = [
  { name: 'production', production: true, branches: ['main'] },
  { name: 'dev', production: false, branches: ['develop'] },
];

const db = useTestDataStore();

beforeEach(async () => {
  jest.clearAllMocks();
  // What a space keeps belongs to its row, which the database requires.
  await db.seed({
    spaces: [
      {
        id: space.id,
        owner_subject: caller.subject,
        name: space.name,
        kind: 'code',
        repo_provider: 'github',
        repo_full_name: space.repo.fullName,
        repo_branch: space.repo.branch,
      },
    ],
  });
  repo = await seenRepository('github', space.repo.fullName, caller.subject);
});

describe('a space’s environments', () => {
  it('start as its production environment, with no branch', async () => {
    expect(await spaceEnvironments(space.id)).toEqual([
      { name: 'production', production: true, branches: [] },
    ]);
  });

  it('are the list it saved, in its order', async () => {
    await stored([usual[1]!, usual[0]!]);
    expect(await spaceEnvironments(space.id)).toEqual([usual[1], usual[0]]);
  });

  it('a stored list is held to the rules: one production environment, with one branch', async () => {
    await stored([
      { name: 'dev', production: false, branches: ['develop'] },
      { name: 'Production', production: false, branches: ['main'] },
    ]);
    expect((await spaceEnvironments(space.id)).map((e) => [e.name, e.production])).toEqual([
      ['dev', false],
      ['Production', true],
    ]);
    await stored([{ name: 'live', production: true, branches: ['main', 'release'] }]);
    expect(await spaceEnvironments(space.id)).toEqual([
      { name: 'live', production: true, branches: ['main'] },
    ]);
  });
});

describe('the repository’s branches', () => {
  it('are read from the space’s host, with the person’s grant', async () => {
    remoteHas('main', 'develop');
    expect(await remoteBranches('github', caller, 'acme/sync-worker')).toEqual({
      ok: true,
      branches: ['main', 'develop'],
    });
    expect(github.githubHostAdapter).toHaveBeenCalledWith(caller);
    expect(bitbucket.bitbucketHostAdapter).not.toHaveBeenCalled();
    await remoteBranches('bitbucket', caller, 'acme/sync-worker');
    expect(bitbucket.bitbucketHostAdapter).toHaveBeenCalledWith(caller);
  });
});

describe('saving the list', () => {
  it('assigns a branch the remote has, and says what was there before', async () => {
    remoteHas('main', 'develop');
    const saved = await saveEnvironments('github', caller, space, usual);
    expect(saved).toEqual({
      ok: true,
      environments: usual,
      before: [{ name: 'production', production: true, branches: [] }],
    });
    expect(await spaceEnvironments(space.id)).toEqual(usual);
    expect((await getDataStore().ciEnvironments.list(repo.id))[0]?.updatedBy).toBe(caller.subject);
  });

  it('refuses a branch the remote does not have, and saves nothing', async () => {
    remoteHas('main');
    const saved = await saveEnvironments('github', caller, space, usual);
    expect(saved).toEqual({
      ok: false,
      problems: [
        'The repository has no branch develop; an environment is assigned branches that exist on the remote.',
      ],
    });
    expect(await getDataStore().ciEnvironments.list(repo.id)).toEqual([]);
  });

  it('refuses to assign while the host cannot list its branches', async () => {
    remoteFails('Connect GitHub on the Connectors page first.');
    expect(await saveEnvironments('github', caller, space, usual)).toEqual({
      ok: false,
      problems: [
        'The repository’s branches could not be listed, so none can be assigned: Connect GitHub on the Connectors page first.',
      ],
    });
    expect(await getDataStore().ciEnvironments.list(repo.id)).toEqual([]);
  });

  it('asks the host only when a branch is newly assigned', async () => {
    await stored(usual);
    const asked = remoteHas('main', 'develop');
    // Renaming, adding an environment, taking a branch off, moving one: no branch is new.
    const next: SpaceEnvironment[] = [
      { name: 'live', production: true, branches: ['main'] },
      { name: 'dev', production: false, branches: [] },
      { name: 'staging', production: false, branches: ['develop'] },
    ];
    expect(await saveEnvironments('github', caller, space, next)).toMatchObject({ ok: true });
    expect(asked).not.toHaveBeenCalled();
    expect(await spaceEnvironments(space.id)).toEqual(next);
  });

  it('keeps a branch assigned before that the remote has since dropped, so it can still be taken off', async () => {
    await stored([
      usual[0]!,
      { name: 'dev', production: false, branches: ['develop', 'feature/gone'] },
    ]);
    remoteHas('main', 'develop', 'release');
    const kept: SpaceEnvironment[] = [
      usual[0]!,
      { name: 'dev', production: false, branches: ['develop', 'feature/gone', 'release'] },
    ];
    expect(await saveEnvironments('github', caller, space, kept)).toMatchObject({ ok: true });
    const off: SpaceEnvironment[] = [
      usual[0]!,
      { name: 'dev', production: false, branches: ['develop', 'release'] },
    ];
    expect(await saveEnvironments('github', caller, space, off)).toMatchObject({ ok: true });
    expect((await spaceEnvironments(space.id))[1]?.branches).toEqual(['develop', 'release']);
  });

  it('a list that breaks a rule comes back with each one, and what was saved stays', async () => {
    await stored(usual);
    remoteHas('main', 'develop', 'release');
    const saved = await saveEnvironments('github', caller, space, [
      { name: 'production', production: true, branches: ['main', 'release'] },
      { name: 'dev', production: false, branches: ['develop', 'main'] },
      { name: 'Dev', production: true, branches: [] },
    ]);
    expect(saved).toEqual({
      ok: false,
      problems: [
        'Two environments are named Dev.',
        'Only one environment is the production one; production and Dev are both marked so.',
        'production is the production environment and deploys from one branch; it was given main and release.',
        'main is assigned to both production and dev; a branch deploys one environment.',
      ],
    });
    expect(await spaceEnvironments(space.id)).toEqual(usual);
  });

  it('a space cannot be left without its production environment', async () => {
    await stored(usual);
    expect(await saveEnvironments('github', caller, space, [usual[1]!])).toEqual({
      ok: false,
      problems: ['One environment is the production one; none is marked so.'],
    });
  });
});

describe('the Environments page', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 18, 10, minute));
  const report = (
    environment: string,
    status: 'started' | 'succeeded' | 'failed',
    commitSha: string,
    run: string,
    when: Date,
    branch = 'develop'
  ) =>
    getDataStore().ciDeployments.record({
      repositoryId: repo.id,
      environment,
      status,
      commitSha,
      branch,
      target: 'onprem-app',
      runId: `github:${run}`,
      runUrl: `https://github.com/acme/sync-worker/actions/runs/${run}`,
      detail: status === 'failed' ? 'health check' : null,
      actor: 'jordan',
      at: when,
    });

  it('a space that set nothing up shows its production environment and the remote’s branches', async () => {
    remoteHas('main', 'develop');
    expect(await environmentsPage('github', caller, space, true)).toEqual({
      host: 'github',
      space: { name: 'sync-worker', repo: 'acme/sync-worker' },
      otherSpaces: 0,
      canEdit: true,
      environments: [
        {
          name: 'production',
          production: true,
          branches: [],
          latest: null,
          running: null,
          health: null,
        },
      ],
      remoteBranches: ['main', 'develop'],
      branchesError: null,
      history: [],
    });
  });

  it('shows each branch: whether the remote still has it, and what the builder keeps for it', async () => {
    await stored([
      usual[0]!,
      { name: 'dev', production: false, branches: ['develop', 'feature/gone'] },
    ]);
    const pipelines = getDataStore().ciPipelines;
    const spec = { checks: [], environments: [] };
    await pipelines.save(repo.id, 'main', { host: 'github', spec, updatedBy: caller.subject });
    await pipelines.markWritten(repo.id, 'main', {
      text: 'name: Pipeline\n',
      pullRequestUrl: 'https://github.com/acme/sync-worker/pull/7',
    });
    await pipelines.save(repo.id, 'develop', {
      host: 'github',
      spec,
      updatedBy: caller.subject,
    });
    // One built for the other host (the repository moved) is not this host's.
    await pipelines.save(repo.id, 'feature/gone', {
      host: 'bitbucket',
      spec,
      updatedBy: caller.subject,
    });
    remoteHas('main', 'develop');
    const page = await environmentsPage('github', caller, space, false);
    expect(page.canEdit).toBe(false);
    expect(page.environments.map((e) => [e.name, e.branches])).toEqual([
      [
        'production',
        [
          {
            name: 'main',
            onRemote: true,
            pipeline: {
              pullRequestUrl: 'https://github.com/acme/sync-worker/pull/7',
              written: true,
            },
          },
        ],
      ],
      [
        'dev',
        [
          { name: 'develop', onRemote: true, pipeline: { pullRequestUrl: null, written: false } },
          { name: 'feature/gone', onRemote: false, pipeline: null },
        ],
      ],
    ]);
  });

  it('gives each environment its health check-ins, by name whatever its case; none when no token was issued', async () => {
    await stored(usual);
    remoteHas('main', 'develop');
    const health = getDataStore().ciHealth;
    await health.issueToken(repo.id, 'Production', {
      hash: 'a'.repeat(64),
      hint: 'x9k2',
      issuedBy: caller.subject,
      at: at(0),
    });
    await health.checkIn('a'.repeat(64), {
      status: 'healthy',
      message: 'queue depth 3',
      version: '1.4.2',
      sentAt: at(5),
      receivedAt: at(6),
      intervalSeconds: 300,
    });
    const page = await environmentsPage('github', caller, space, true);
    expect(page.environments.map((e) => [e.name, e.health])).toEqual([
      [
        'production',
        {
          tokenHint: 'x9k2',
          issuedAt: at(0).toISOString(),
          status: 'healthy',
          message: 'queue depth 3',
          version: '1.4.2',
          sentAt: at(5).toISOString(),
          receivedAt: at(6).toISOString(),
          intervalSeconds: 300,
          checkins: 1,
        },
      ],
      ['dev', null],
    ]);
    // The token's hash is not the page's to have.
    expect(JSON.stringify(page)).not.toContain('a'.repeat(64));
  });

  it('says why the branches could not be listed, and does not guess which are gone', async () => {
    await stored(usual);
    remoteFails('GitHub answered 502.');
    const page = await environmentsPage('github', caller, space, true);
    expect(page.remoteBranches).toBeNull();
    expect(page.branchesError).toBe('GitHub answered 502.');
    expect(page.environments.flatMap((e) => e.branches.map((b) => b.onRemote))).toEqual([
      null,
      null,
    ]);
  });

  it('shows what each environment’s pipelines last reported, and what runs there', async () => {
    await stored(usual);
    remoteHas('main', 'develop');
    await report('production', 'succeeded', 'aaa1111', '90', at(0), 'main');
    await report('dev', 'succeeded', 'bbb2222', '101', at(5));
    await report('dev', 'failed', 'ccc3333', '102', at(9));
    const page = await environmentsPage('github', caller, space, true);
    const [production, dev] = page.environments;
    expect(production?.latest).toMatchObject({ commit: 'aaa1111', status: 'succeeded' });
    expect(production?.running).toEqual(production?.latest);
    // The newest failed: it is the latest, and the one before still runs.
    expect(dev?.latest).toMatchObject({
      environment: 'dev',
      commit: 'ccc3333',
      status: 'failed',
      detail: 'health check',
      branch: 'develop',
      target: 'onprem-app',
      runId: 'github:102',
      runUrl: 'https://github.com/acme/sync-worker/actions/runs/102',
      actor: 'jordan',
      startedAt: at(9).toISOString(),
      finishedAt: at(9).toISOString(),
    });
    expect(dev?.running).toMatchObject({ commit: 'bbb2222', status: 'succeeded' });
    // The history is every environment's, newest first.
    expect(page.history.map((d) => [d.environment, d.commit])).toEqual([
      ['dev', 'ccc3333'],
      ['dev', 'bbb2222'],
      ['production', 'aaa1111'],
    ]);
  });

  it('a deploy under way is the latest; nothing runs until one succeeds', async () => {
    await stored(usual);
    remoteHas('main', 'develop');
    await report('dev', 'started', 'bbb2222', '101', at(5));
    const page = await environmentsPage('github', caller, space, true);
    expect(page.environments[1]?.latest).toMatchObject({ status: 'started', finishedAt: null });
    expect(page.environments[1]?.running).toBeNull();
  });

  it('a report under another spelling of the environment’s name is still its', async () => {
    await stored(usual);
    remoteHas('main', 'develop');
    await report('Dev', 'succeeded', 'bbb2222', '101', at(5));
    const page = await environmentsPage('github', caller, space, true);
    expect(page.environments[1]?.running).toMatchObject({ commit: 'bbb2222' });
  });
});

describe('what a save changed, for the audit log', () => {
  it('names what was added, removed, assigned and taken off', () => {
    expect(
      environmentChanges(
        [
          { name: 'production', production: true, branches: ['main'] },
          { name: 'dev', production: false, branches: ['develop', 'feature/intake'] },
          { name: 'qa', production: false, branches: [] },
        ],
        [
          { name: 'production', production: true, branches: ['release'] },
          { name: 'Dev', production: false, branches: ['develop'] },
          { name: 'staging', production: false, branches: ['feature/intake'] },
        ]
      )
    ).toEqual([
      'added staging',
      'removed qa',
      'production ← release',
      'production no longer ← main',
      'Dev no longer ← feature/intake',
      'staging ← feature/intake',
    ]);
  });

  it('is nothing when the list is as it was', () => {
    expect(environmentChanges(usual, usual)).toEqual([]);
  });

  it('a rename reads as one removed and one added, with its branches', () => {
    expect(
      environmentChanges(
        [{ name: 'production', production: true, branches: ['main'] }],
        [{ name: 'live', production: true, branches: ['main'] }]
      )
    ).toEqual(['added live', 'removed production', 'live ← main']);
  });
});

describe('two people with a code space each on one repository', () => {
  const theirs = {
    id: '00000000-0000-4000-8000-000000000e02',
    name: 'grace’s sync-worker',
    ownerSubject: 'auth0|grace',
    // Typed with capitals: the same repository.
    repo: { provider: 'github', fullName: 'Acme/Sync-Worker', branch: 'main' },
  };
  const grace = { subject: theirs.ownerSubject, origin: caller.origin };

  beforeEach(async () => {
    await db.seed({
      spaces: [
        {
          id: theirs.id,
          owner_subject: theirs.ownerSubject,
          name: theirs.name,
          kind: 'code',
          repo_provider: 'github',
          repo_full_name: theirs.repo.fullName,
          repo_branch: 'main',
        },
      ],
    });
    remoteHas('main', 'develop');
  });

  it('see the same environments, pipelines and deployments, and each is told the other is there', async () => {
    await seenRepository('github', theirs.repo.fullName, grace.subject);
    await saveEnvironments('github', caller, space, usual);
    await getDataStore().ciDeployments.record({
      repositoryId: repo.id,
      environment: 'dev',
      status: 'succeeded',
      commitSha: 'abc1234',
      branch: 'develop',
      target: null,
      runId: 'github:7',
      runUrl: null,
      detail: null,
      actor: null,
      at: new Date(Date.UTC(2026, 10, 18, 10, 0)),
    });
    const mine = await environmentsPage('github', caller, space, true);
    const hers = await environmentsPage('github', grace, theirs, true);
    expect(hers.environments).toEqual(mine.environments);
    expect(hers.history).toEqual(mine.history);
    expect(hers.history.map((d) => d.runId)).toEqual(['github:7']);
    expect([mine.otherSpaces, hers.otherSpaces]).toEqual([1, 1]);
    expect(await spaceEnvironments(theirs.id)).toEqual(usual);
  });

  it('a change one makes is the other’s too', async () => {
    await seenRepository('github', theirs.repo.fullName, grace.subject);
    await saveEnvironments('github', caller, space, usual);
    const next = [...usual, { name: 'staging', production: false, branches: [] }];
    expect((await saveEnvironments('github', grace, theirs, next)).ok).toBe(true);
    expect(await spaceEnvironments(space.id)).toEqual(next);
  });

  it('a space whose owner was never seen to read the repository shows none of it', async () => {
    await saveEnvironments('github', caller, space, usual);
    await getDataStore().ciHealth.issueToken(repo.id, 'production', {
      hash: 'c'.repeat(64),
      hint: 'cccc',
      issuedBy: caller.subject,
      at: new Date(),
    });
    const hers = await environmentsPage('github', grace, theirs, true);
    expect(hers.environments).toEqual([
      {
        name: 'production',
        production: true,
        branches: [],
        latest: null,
        running: null,
        health: null,
      },
    ]);
    expect(hers.history).toEqual([]);
    expect(await spaceEnvironments(theirs.id)).toEqual([
      { name: 'production', production: true, branches: [] },
    ]);
  });
});
