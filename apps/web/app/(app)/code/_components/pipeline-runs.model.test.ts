import type { HostPipelineRun } from '@/lib/code/repo-host';
import {
  branchOptions,
  countLine,
  durationText,
  emptyRuns,
  initialRunsFilter,
  isFiltered,
  pipelinesLabel,
  runHeading,
  runStateLook,
  runsFilterReducer,
  shownRuns,
  stateOptions,
  type RunsFilter,
  type RunsFilterAction,
} from './pipeline-runs.model';

function run(id: string, overrides: Partial<HostPipelineRun> = {}): HostPipelineRun {
  return {
    id,
    state: 'success',
    ref: 'main',
    url: `https://github.com/acme/shop/actions/runs/${id}`,
    startedAt: '2026-09-21T09:30:00Z',
    ...overrides,
  };
}

const runs: HostPipelineRun[] = [
  run('5', { state: 'running', ref: 'feature/retry-invoices' }),
  run('4', { state: 'failure', ref: 'feature/retry-invoices' }),
  run('3', { state: 'success', ref: 'main' }),
  run('2', { state: 'success', ref: 'develop' }),
  run('1', { state: 'failure', ref: 'main' }),
];

const fold = (...actions: RunsFilterAction[]): RunsFilter =>
  actions.reduce(runsFilterReducer, initialRunsFilter);
const ids = (list: HostPipelineRun[]) => list.map((entry) => entry.id);

describe('the tab', () => {
  it('is Actions on GitHub and Pipelines on Bitbucket', () => {
    expect(pipelinesLabel('github')).toBe('Actions');
    expect(pipelinesLabel('bitbucket')).toBe('Pipelines');
  });
});

describe('the list of runs', () => {
  it('opens on every run in the repository, newest first as the host gave them', () => {
    expect(ids(shownRuns(runs, initialRunsFilter))).toEqual(['5', '4', '3', '2', '1']);
    expect(countLine(runs, initialRunsFilter)).toBe('5 runs');
    expect(isFiltered(initialRunsFilter)).toBe(false);
  });

  it('a branch picked shows only that branch’s runs, and says how many of all', () => {
    const filter = fold({ type: 'branch', branch: 'main' });
    expect(ids(shownRuns(runs, filter))).toEqual(['3', '1']);
    expect(countLine(runs, filter)).toBe('2 of 5 runs');
  });

  it('a state picked narrows the branch’s runs further', () => {
    const filter = fold({ type: 'branch', branch: 'main' }, { type: 'state', state: 'failure' });
    expect(ids(shownRuns(runs, filter))).toEqual(['1']);
  });

  it('a state alone shows that state on every branch', () => {
    expect(ids(shownRuns(runs, fold({ type: 'state', state: 'failure' })))).toEqual(['4', '1']);
  });

  it('All branches (an empty pick) and Clear go back to every run', () => {
    expect(fold({ type: 'branch', branch: 'main' }, { type: 'branch', branch: '' })).toEqual(
      initialRunsFilter
    );
    expect(
      fold(
        { type: 'branch', branch: 'main' },
        { type: 'state', state: 'success' },
        { type: 'cleared' }
      )
    ).toEqual(initialRunsFilter);
  });
});

describe('what can be picked', () => {
  it('offers each branch a run was on, by name', () => {
    expect(branchOptions(runs, initialRunsFilter)).toEqual([
      'develop',
      'feature/retry-invoices',
      'main',
    ]);
  });

  it('keeps the picked branch after a refresh that has no run on it', () => {
    const filter = fold({ type: 'branch', branch: 'release/2.0' });
    expect(branchOptions(runs, filter)).toContain('release/2.0');
    expect(shownRuns(runs, filter)).toEqual([]);
  });

  it('offers the states the runs are in, failures first', () => {
    expect(stateOptions(runs, initialRunsFilter)).toEqual([
      { state: 'failure', label: 'Failure' },
      { state: 'running', label: 'Running' },
      { state: 'success', label: 'Success' },
    ]);
  });
});

describe('an empty list', () => {
  it('says there are no runs yet when the repository has none, in the host’s words', () => {
    expect(emptyRuns([], initialRunsFilter, 'github')).toEqual({
      title: 'No runs yet',
      detail: 'GitHub has no workflow runs for this repository. Set one up from Environments.',
    });
    expect(emptyRuns([], initialRunsFilter, 'bitbucket')?.detail).toMatch(/^Bitbucket has no/);
  });

  it('says nothing matches when the filters leave none', () => {
    const filter = fold({ type: 'branch', branch: 'develop' }, { type: 'state', state: 'failure' });
    expect(emptyRuns(runs, filter, 'github')?.title).toBe('No runs match');
  });

  it('is not shown while there are runs to show', () => {
    expect(emptyRuns(runs, initialRunsFilter, 'github')).toBeNull();
  });
});

describe('one run', () => {
  it('a state reads the same as on a branch’s Runs tab', () => {
    expect(runStateLook('success')).toEqual({ tone: 'green', label: 'Success' });
    expect(runStateLook('failure')).toEqual({ tone: 'red', label: 'Failure' });
    expect(runStateLook('running')).toEqual({ tone: 'blue', label: 'Running' });
    expect(runStateLook('other')).toEqual({ tone: 'gray', label: 'Unknown' });
  });

  it('is headed by its title with its workflow under it', () => {
    expect(runHeading(run('7', { title: 'Retry failed invoices', name: 'CI' }))).toEqual({
      title: 'Retry failed invoices',
      workflow: 'CI',
    });
  });

  it('with no title, by its workflow, and with neither, by its number', () => {
    expect(runHeading(run('7', { name: 'deploy' }))).toEqual({ title: 'deploy', workflow: null });
    expect(runHeading(run('7'))).toEqual({ title: 'Run #7', workflow: null });
  });

  it('a finished run says how long it took', () => {
    expect(durationText(run('7', { durationSeconds: 245 }), 0)).toBe('4m 05s');
    expect(durationText(run('7', { durationSeconds: 12 }), 0)).toBe('12s');
  });

  it('a running run says how long it has been going when the runs were read', () => {
    const now = Date.parse('2026-09-21T09:32:30Z');
    expect(durationText(run('7', { state: 'running' }), now)).toBe('running for 2m 30s');
  });

  it('says nothing when the length is not known', () => {
    expect(durationText(run('7'), Date.parse('2026-09-21T10:00:00Z'))).toBe('');
    expect(durationText(run('7', { state: 'running', startedAt: '' }), 0)).toBe('');
  });
});
