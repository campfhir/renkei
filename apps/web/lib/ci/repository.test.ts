/**
 * Whose a repository's records are, on a database of the test's own with
 * the host scripted: one repository for every spelling of its name; a
 * space shows what its repository keeps once its owner was seen to read
 * the repository on its host, with their own connection; the host is
 * asked again after a day, forgives a week when it cannot be asked, and
 * an owner it keeps refusing is forgotten; people a space is shared with
 * come in on its owner's standing.
 */

jest.mock('@/lib/code/repo-host-github', () => ({ githubHostAdapter: jest.fn() }));
jest.mock('@/lib/code/repo-host-bitbucket', () => ({ bitbucketHostAdapter: jest.fn() }));

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import {
  SEEN_FOR_MS,
  SEEN_GRACE_MS,
  hostOf,
  openRepository,
  repositoryFor,
  repositoryOfSpace,
  repositoryRefusal,
  sightingAt,
} from './repository';

const github = jest.requireMock<{ githubHostAdapter: jest.Mock }>('@/lib/code/repo-host-github');
const bitbucket = jest.requireMock<{ bitbucketHostAdapter: jest.Mock }>(
  '@/lib/code/repo-host-bitbucket'
);

const NOW = new Date('2026-12-22T10:00:00Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);
const ada = { subject: 'auth0|ada', origin: 'https://renkei.example' };
const grace = { subject: 'auth0|grace', origin: 'https://renkei.example' };
const adas = {
  ownerSubject: ada.subject,
  repo: { provider: 'github', fullName: 'Acme/Portal' },
};

/** The host shows the repository, or refuses with this; answers the mock so a test can count the asks. */
function hostAnswers(error?: string): jest.Mock {
  const listBranches = jest.fn(async () =>
    error ? { ok: false, error } : { ok: true, branches: [{ name: 'main', headSha: 'abc' }] }
  );
  github.githubHostAdapter.mockReturnValue({ listBranches });
  bitbucket.bitbucketHostAdapter.mockReturnValue({ listBranches });
  return listBranches;
}

useTestDataStore();

beforeEach(() => {
  jest.clearAllMocks();
});

describe('a repository', () => {
  it('is one, however its name was typed, and another on the other host', async () => {
    const one = await repositoryFor('github', 'Acme/Portal');
    const same = await repositoryFor('github', ' acme/portal ');
    const other = await repositoryFor('bitbucket', 'acme/portal');
    expect(same.id).toBe(one.id);
    expect(other.id).not.toBe(one.id);
    expect(one.fullName).toBe('acme/portal');
  });

  it('on GitHub is known by the name its tokens use from the start; on Bitbucket not until asked', async () => {
    expect((await repositoryFor('github', 'Acme/Portal')).repoKey).toBe('acme/portal');
    expect((await repositoryFor('bitbucket', 'acme/portal')).repoKey).toBeNull();
  });

  it('is on the host its space’s provider names', () => {
    expect([hostOf('github'), hostOf('atlassian-bitbucket'), hostOf('gitlab')]).toEqual([
      'github',
      'bitbucket',
      null,
    ]);
  });
});

describe('a sighting', () => {
  it('stands for a day, is forgiven for a week, and then is none', () => {
    expect(sightingAt(null, NOW)).toBe('none');
    expect(sightingAt(NOW, later(SEEN_FOR_MS - 1))).toBe('fresh');
    expect(sightingAt(NOW, later(SEEN_FOR_MS))).toBe('stale');
    expect(sightingAt(NOW, later(SEEN_GRACE_MS))).toBe('none');
  });
});

describe('an owner opening their space', () => {
  it('is asked of the host with their own connection, and then the space shows its repository', async () => {
    const asked = hostAnswers();
    expect(await repositoryOfSpace(adas)).toBeNull();
    const opened = await openRepository(ada, adas, NOW);
    expect(opened).toMatchObject({ ok: true, repository: { fullName: 'acme/portal' } });
    expect(github.githubHostAdapter).toHaveBeenCalledWith(ada);
    expect(asked).toHaveBeenCalledWith('acme/portal');
    expect((await repositoryOfSpace(adas))?.fullName).toBe('acme/portal');
  });

  it('is not asked again within the day, and is after it', async () => {
    const asked = hostAnswers();
    await openRepository(ada, adas, NOW);
    await openRepository(ada, adas, later(SEEN_FOR_MS - 1));
    expect(asked).toHaveBeenCalledTimes(1);
    await openRepository(ada, adas, later(SEEN_FOR_MS));
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('who only typed a name the host will not show them is shown nothing of it, and told why', async () => {
    hostAnswers('GitHub could not find that.');
    expect(await openRepository(ada, adas, NOW)).toEqual({
      ok: false,
      error:
        'GitHub did not show you acme/portal, so its pipelines, environments and deployments are not shown here: GitHub could not find that.',
    });
    expect(await repositoryOfSpace(adas)).toBeNull();
    expect(await repositoryRefusal(ada.subject, adas)).toContain('GitHub did not show you');
  });

  it('seen within the week is not turned away by a host that cannot be asked', async () => {
    hostAnswers();
    await openRepository(ada, adas, NOW);
    hostAnswers('GitHub API answered 502');
    expect((await openRepository(ada, adas, later(SEEN_FOR_MS))).ok).toBe(true);
    expect(await repositoryOfSpace(adas)).not.toBeNull();
  });

  it('refused for longer than that is forgotten, and the space shows nothing again', async () => {
    hostAnswers();
    await openRepository(ada, adas, NOW);
    hostAnswers('GitHub could not find that.');
    expect((await openRepository(ada, adas, later(SEEN_GRACE_MS))).ok).toBe(false);
    expect(await repositoryOfSpace(adas)).toBeNull();
  });
});

describe('two owners on one repository', () => {
  const graces = {
    ownerSubject: grace.subject,
    repo: { provider: 'github', fullName: 'acme/portal' },
  };

  it('reach the same repository, each on their own standing', async () => {
    hostAnswers();
    const mine = await openRepository(ada, adas, NOW);
    expect(await repositoryOfSpace(graces)).toBeNull();
    const hers = await openRepository(grace, graces, NOW);
    expect(mine.ok && hers.ok && mine.repository.id === hers.repository.id).toBe(true);
    expect(await repositoryOfSpace(graces)).not.toBeNull();
  });
});

describe('someone a space is shared with', () => {
  it('comes in on the owner’s standing, and the host is not asked for them', async () => {
    const asked = hostAnswers();
    expect(await openRepository(grace, adas, NOW)).toEqual({
      ok: false,
      error:
        'This space’s owner has not been seen to read Acme/Portal on GitHub, so its pipelines, environments and deployments are not shown here; they show once the owner opens the space.',
    });
    await openRepository(ada, adas, NOW);
    asked.mockClear();
    expect((await openRepository(grace, adas, NOW)).ok).toBe(true);
    expect(asked).not.toHaveBeenCalled();
    // It made them no reader of the repository in their own right.
    const repository = await repositoryFor('github', 'acme/portal');
    expect(
      await getDataStore().ciRepositories.readersAmong(repository.id, [ada.subject, grace.subject])
    ).toEqual([ada.subject]);
  });
});

describe('a space on no Bitbucket or GitHub repository', () => {
  it('has no repository to show', async () => {
    const local = { ownerSubject: ada.subject, repo: null };
    expect(await repositoryOfSpace(local)).toBeNull();
    expect(await openRepository(ada, local, NOW)).toEqual({
      ok: false,
      error: 'Only a Bitbucket or GitHub repository has a pipeline.',
    });
  });
});
