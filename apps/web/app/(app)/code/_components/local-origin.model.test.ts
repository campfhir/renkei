import type { OriginView } from '@/lib/code/local/origin-view';
import {
  branchLine,
  initialLocalOrigin,
  localOriginReducer,
  originLabel,
  pullBadge,
  reachNote,
  runBadge,
} from './local-origin.model';

const github = {
  provider: 'github' as const,
  hostName: 'GitHub' as const,
  fullName: 'acme/site',
  url: 'https://github.com/acme/site',
  reachable: true,
  error: null,
  pullRequest: null,
  openPullRequests: 0,
  run: null,
};

function view(over: Partial<OriginView> = {}): OriginView {
  return {
    repo: true,
    branch: 'fix-timeout',
    upstream: 'origin/fix-timeout',
    ahead: 0,
    behind: 0,
    origin: 'git@github.com:acme/site.git',
    host: github,
    ...over,
  };
}

describe('the repository a local folder pushes to', () => {
  it('says how far the branch is from what was pushed', () => {
    expect(branchLine(view())).toBe('fix-timeout · up to date with origin/fix-timeout');
    expect(branchLine(view({ ahead: 2, behind: 1 }))).toBe('fix-timeout · 2 to push, 1 to pull');
    expect(branchLine(view({ upstream: null }))).toBe('fix-timeout · not pushed yet');
    expect(branchLine(view({ origin: null, host: null }))).toBe('fix-timeout · no remote');
    expect(branchLine(view({ repo: false }))).toBeNull();
  });

  it('names origin by its host’s repository, or by the remote the machine has', () => {
    expect(originLabel(view())).toBe('GitHub · acme/site');
    expect(originLabel(view({ origin: '/srv/git/site.git', host: null }))).toBe(
      '/srv/git/site.git'
    );
    expect(originLabel(view({ origin: null, host: null }))).toBeNull();
  });

  it('a repository the person’s account cannot read says why, and that pushing still works', () => {
    expect(reachNote(view())).toBeNull();
    const note = reachNote(
      view({ host: { ...github, reachable: false, error: 'Connect GitHub first' } })
    );
    expect(note).toContain('Connect GitHub first');
    expect(note).toContain("Pushing still goes through your machine's git");
  });

  it('shows the pull request open from the branch and its latest CI run', () => {
    const pullRequest = {
      number: 42,
      title: 'Fix the timeout',
      state: 'open' as const,
      draft: false,
      sourceBranch: 'fix-timeout',
      destinationBranch: 'main',
      author: 'ada',
      updatedAt: '2026-12-01T00:00:00Z',
      url: 'https://github.com/acme/site/pull/42',
    };
    const run = {
      id: '7',
      state: 'failure' as const,
      ref: 'fix-timeout',
      url: 'https://github.com/acme/site/actions/runs/7',
      startedAt: '2026-12-01T00:00:00Z',
    };
    const shown = view({ host: { ...github, pullRequest, run } });
    expect(pullBadge(shown)).toEqual({
      text: '#42 Fix the timeout',
      url: pullRequest.url,
      tone: 'green',
    });
    expect(
      pullBadge(view({ host: { ...github, pullRequest: { ...pullRequest, draft: true } } }))?.tone
    ).toBe('neutral');
    expect(runBadge(shown)).toEqual({ text: 'CI failed', tone: 'red', url: run.url });
    expect(pullBadge(view())).toBeNull();
    expect(runBadge(view())).toBeNull();
  });

  it('a machine that drops off leaves what was last read on screen', () => {
    const read = localOriginReducer(initialLocalOrigin, { type: 'answered', view: view() });
    const dropped = localOriginReducer(read, { type: 'failed', error: 'not connected' });
    expect(dropped.view).toEqual(view());
    expect(dropped.error).toBeNull();
    expect(localOriginReducer(initialLocalOrigin, { type: 'failed', error: 'no' }).error).toBe(
      'no'
    );
  });
});
