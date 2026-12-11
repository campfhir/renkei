/**
 * Which branches a chat may clean up — its own, by name, and none with an
 * open pull request — and the remote delete on each host, a branch
 * already gone not being an error.
 */

jest.mock('./github-browse', () => ({ githubAuthOf: jest.fn() }));
jest.mock('./bitbucket-browse', () => ({ bitbucketAuthOf: jest.fn() }));

import { cleanupRefusal, deleteRemoteBranch } from './branch-cleanup';

const github = jest.requireMock<{ githubAuthOf: jest.Mock }>('./github-browse');
const bitbucket = jest.requireMock<{ bitbucketAuthOf: jest.Mock }>('./bitbucket-browse');

/** A host that answers every call with this status, and records what it was asked. */
function host(status: number) {
  const calls: { method: string; path: string }[] = [];
  return {
    calls,
    kind: 'oauth' as const,
    fetch: jest.fn(async (_scopes: readonly string[], path: string, init?: { method?: string }) => {
      calls.push({ method: init?.method ?? 'GET', path });
      return status === 204
        ? new Response(null, { status })
        : new Response(
            JSON.stringify({
              message:
                status === 403
                  ? 'Resource not accessible by integration'
                  : 'Reference does not exist',
            }),
            { status }
          );
    }),
  };
}

const CHAT = '00000000-0000-4000-8000-abcdef123456';
const own = 'renkei/abcdef123456';
const ask = (branch: string, extra: Partial<Parameters<typeof cleanupRefusal>[0]> = {}) =>
  cleanupRefusal({
    branch,
    chatId: CHAT,
    baseBranch: 'main',
    openPullRequestBranches: [],
    ...extra,
  });

describe('cleanupRefusal', () => {
  it("lets a chat clean up its own branch, its helper bots' and the ones it named for itself", () => {
    expect(ask(own)).toBeNull();
    expect(ask(`${own}-sub-1a2b3c4d`)).toBeNull();
    expect(ask(`${own}-fix-login`)).toBeNull();
  });

  it("refuses another chat's branch, the pipeline's, a person's and one only sharing a prefix", () => {
    expect(ask('renkei/ffffff000000')).toContain('not this chat’s');
    expect(ask('renkei/pipeline')).toContain('not this chat’s');
    expect(ask('feature/login')).toContain(`named ${own}-…`);
    expect(ask(`${own}x`)).toContain('not this chat’s');
  });

  it('never deletes the base branch', () => {
    expect(ask('main')).toContain('base branch');
  });

  it('refuses a branch with an open pull request', () => {
    expect(ask(own, { openPullRequestBranches: [own] })).toContain('open pull request');
  });

  it('asks for a name', () => {
    expect(ask('')).toBe('Name the branch to clean up.');
  });
});

describe('deleteRemoteBranch', () => {
  const input = {
    repoFullName: 'acme/site',
    branch: 'renkei/abcdef123456-fix',
    subject: 'ann',
    origin: '',
  };

  it('deletes the ref on GitHub, its path kept whole', async () => {
    const auth = host(204);
    github.githubAuthOf.mockReturnValue(auth);
    expect(await deleteRemoteBranch({ ...input, provider: 'github' })).toEqual({
      ok: true,
      existed: true,
    });
    expect(auth.calls).toEqual([
      { method: 'DELETE', path: '/repos/acme/site/git/refs/heads/renkei/abcdef123456-fix' },
    ]);
  });

  it('answers a branch already gone as not there, not as a failure', async () => {
    github.githubAuthOf.mockReturnValue(host(422));
    expect(await deleteRemoteBranch({ ...input, provider: 'github' })).toEqual({
      ok: true,
      existed: false,
    });
  });

  it('deletes the branch on Bitbucket by its encoded name', async () => {
    const auth = host(204);
    bitbucket.bitbucketAuthOf.mockReturnValue(auth);
    expect(await deleteRemoteBranch({ ...input, provider: 'atlassian-bitbucket' })).toEqual({
      ok: true,
      existed: true,
    });
    expect(auth.calls).toEqual([
      { method: 'DELETE', path: '/repositories/acme/site/refs/branches/renkei%2Fabcdef123456-fix' },
    ]);
  });

  it('passes on a refusal that is not about the branch being gone', async () => {
    github.githubAuthOf.mockReturnValue(host(403));
    expect(await deleteRemoteBranch({ ...input, provider: 'github' })).toMatchObject({ ok: false });
  });
});
