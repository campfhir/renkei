/** When a chat may merge a pull request, from what the host reports about it. */

import { mergeRefusal, pipelineVerdict, type PrSnapshot } from './pr-merge-gate';

const green: PrSnapshot = {
  number: 42,
  title: 'Fix the build',
  url: 'https://github.com/acme/site/pull/42',
  state: 'open',
  draft: false,
  sourceBranch: 'fix',
  destinationBranch: 'main',
  headSha: 'abc',
  mergeCommit: '',
  mergeable: true,
  checks: [
    { name: 'CI', state: 'success' },
    { name: 'lint', state: 'neutral' },
  ],
  reviews: [{ reviewer: 'erin', state: 'approved' }],
};

describe('pipelineVerdict', () => {
  it('is failing on any failure, running on anything unfinished, green when some passed and none failed', () => {
    expect(pipelineVerdict(green.checks)).toBe('green');
    expect(pipelineVerdict([...green.checks, { name: 'e2e', state: 'failure' }])).toBe('failing');
    expect(pipelineVerdict([...green.checks, { name: 'e2e', state: 'pending' }])).toBe('running');
    expect(pipelineVerdict([])).toBe('none');
    expect(pipelineVerdict([{ name: 'skipped', state: 'neutral' }])).toBe('none');
  });
});

describe('mergeRefusal', () => {
  it('lets an open, clean, approved pull request with green checks through', () => {
    expect(mergeRefusal(green)).toBeNull();
  });

  it('refuses one that is merged, closed or a draft', () => {
    expect(mergeRefusal({ ...green, state: 'merged' })).toContain('already merged');
    expect(mergeRefusal({ ...green, state: 'closed' })).toContain('closed');
    expect(mergeRefusal({ ...green, draft: true })).toContain('draft');
  });

  it('refuses one with conflicts, naming the branch', () => {
    expect(mergeRefusal({ ...green, mergeable: false })).toContain('conflicts with main');
  });

  it('lets one through whose mergeability the host has not worked out yet', () => {
    expect(mergeRefusal({ ...green, mergeable: null })).toBeNull();
  });

  it('refuses while a reviewer is asking for changes', () => {
    expect(
      mergeRefusal({ ...green, reviews: [{ reviewer: 'erin', state: 'changes_requested' }] })
    ).toContain('requested by erin');
  });

  it('names the failing or unfinished checks', () => {
    expect(
      mergeRefusal({ ...green, checks: [...green.checks, { name: 'e2e', state: 'failure' }] })
    ).toContain('“e2e”');
    expect(mergeRefusal({ ...green, checks: [{ name: 'e2e', state: 'running' }] })).toContain(
      'still running on the head commit: “e2e”'
    );
  });

  it('leaves a pull request with no checks to the person', () => {
    expect(mergeRefusal({ ...green, checks: [] })).toContain('Ask the person to merge it');
  });
});
