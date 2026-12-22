/** How a commit's Bitbucket build statuses read when a run was started again. */

import { bitbucketConclusion, standingStatuses } from './repo-host-lite';

const status = (state: string, created: string, updated: string) => ({
  state,
  created_on: created,
  updated_on: updated,
});

const conclusion = (statuses: Record<string, unknown>[]) =>
  bitbucketConclusion(standingStatuses(statuses).map((entry) => String(entry.state)));

describe('standingStatuses', () => {
  const failedFirst = status('FAILED', '2026-12-22T10:00:00Z', '2026-12-22T10:05:00Z');

  it('a re-run that passes reads as passed, not as the failure it repeats', () => {
    expect(
      conclusion([
        failedFirst,
        status('SUCCESSFUL', '2026-12-22T11:00:00Z', '2026-12-22T11:06:00Z'),
      ])
    ).toBe('success');
  });

  it('a re-run still going reads as running', () => {
    expect(
      conclusion([
        failedFirst,
        status('INPROGRESS', '2026-12-22T11:00:00Z', '2026-12-22T11:00:00Z'),
      ])
    ).toBe('running');
  });

  it('two pipelines started side by side both count', () => {
    expect(
      conclusion([
        status('FAILED', '2026-12-22T10:00:00Z', '2026-12-22T10:05:00Z'),
        status('SUCCESSFUL', '2026-12-22T10:00:30Z', '2026-12-22T10:09:00Z'),
      ])
    ).toBe('failure');
  });

  it('statuses with no dates all count, as before', () => {
    expect(conclusion([{ state: 'FAILED' }, { state: 'SUCCESSFUL' }])).toBe('failure');
  });
});
