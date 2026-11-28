/** How the host's check and review vocabularies read as one. */

import { commitStatusState, githubCheckRunState, latestReviews } from './pr-snapshot';

describe('githubCheckRunState', () => {
  it('reads queued as pending, in progress as running, and a finished run by its conclusion', () => {
    expect(githubCheckRunState('queued', '')).toBe('pending');
    expect(githubCheckRunState('in_progress', '')).toBe('running');
    expect(githubCheckRunState('completed', 'success')).toBe('success');
    expect(githubCheckRunState('completed', 'skipped')).toBe('neutral');
    expect(githubCheckRunState('completed', 'neutral')).toBe('neutral');
    expect(githubCheckRunState('completed', 'cancelled')).toBe('failure');
    expect(githubCheckRunState('completed', 'timed_out')).toBe('failure');
  });
});

describe('commitStatusState', () => {
  it("reads GitHub's and Bitbucket's words alike", () => {
    expect(commitStatusState('success')).toBe('success');
    expect(commitStatusState('SUCCESSFUL')).toBe('success');
    expect(commitStatusState('pending')).toBe('pending');
    expect(commitStatusState('INPROGRESS')).toBe('running');
    expect(commitStatusState('error')).toBe('failure');
    expect(commitStatusState('FAILED')).toBe('failure');
    expect(commitStatusState('STOPPED')).toBe('failure');
  });
});

describe('latestReviews', () => {
  it("keeps each reviewer's latest verdict; a later comment does not replace it", () => {
    expect(
      latestReviews([
        { reviewer: 'erin', state: 'changes_requested' },
        { reviewer: 'sam', state: 'commented' },
        { reviewer: 'erin', state: 'approved' },
        { reviewer: 'erin', state: 'commented' },
      ])
    ).toEqual([
      { reviewer: 'erin', state: 'approved' },
      { reviewer: 'sam', state: 'commented' },
    ]);
  });
});
