/**
 * A code space's Actions tab (GitHub) or Pipelines tab (Bitbucket)
 * (pipeline-runs.tsx): the newest runs across the whole repository, as
 * the server read them, narrowed in the browser by branch and by state.
 * The runs are the page's props, read again on Refresh; what is held
 * here is only what the person picked. Tested in
 * pipeline-runs.model.test.ts.
 *
 * A run's state reads the same here as on a branch's Runs tab
 * (actions-page.tsx): `runStateLook` is both of theirs.
 */

import type { HostPipelineRun, HostPipelineState } from '@/lib/code/repo-host';
import { formatDurationMs } from '@/lib/duration';

export type RunTone = 'green' | 'red' | 'blue' | 'gray';

const LOOKS: Record<HostPipelineState, { tone: RunTone; label: string }> = {
  success: { tone: 'green', label: 'Success' },
  failure: { tone: 'red', label: 'Failure' },
  running: { tone: 'blue', label: 'Running' },
  pending: { tone: 'gray', label: 'Pending' },
  other: { tone: 'gray', label: 'Unknown' },
};

/** The order states are offered in, whatever order the runs came in. */
const STATE_ORDER: HostPipelineState[] = ['failure', 'running', 'pending', 'success', 'other'];

/** A run's state as a badge: green when it passed, red when it failed, blue while it runs. */
export function runStateLook(state: HostPipelineState): { tone: RunTone; label: string } {
  return LOOKS[state];
}

/** Which host the repository is on, which names the tab and the words on it. */
export type PipelineHost = 'github' | 'bitbucket';

/** The tab's name, as each host calls its runs. */
export function pipelinesLabel(host: PipelineHost): 'Actions' | 'Pipelines' {
  return host === 'github' ? 'Actions' : 'Pipelines';
}

// ── What the person picked ──

/** A branch and a state to narrow by; null is every one. */
export interface RunsFilter {
  branch: string | null;
  state: HostPipelineState | null;
}

export type RunsFilterAction =
  | { type: 'branch'; branch: string | null }
  | { type: 'state'; state: HostPipelineState | null }
  | { type: 'cleared' };

export const initialRunsFilter: RunsFilter = { branch: null, state: null };

export function runsFilterReducer(filter: RunsFilter, action: RunsFilterAction): RunsFilter {
  switch (action.type) {
    case 'branch':
      return { ...filter, branch: action.branch || null };
    case 'state':
      return { ...filter, state: action.state };
    case 'cleared':
      return initialRunsFilter;
  }
}

// ── What the list shows ──

/**
 * The branches to narrow by: each one a run was on, by name. The one
 * picked stays offered after a Refresh that no longer has a run on it,
 * so the box still says what the list is narrowed to.
 */
export function branchOptions(runs: HostPipelineRun[], filter: RunsFilter): string[] {
  const names = new Set(runs.map((run) => run.ref).filter(Boolean));
  if (filter.branch) names.add(filter.branch);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** The states to narrow by: those the runs are in, failures first; the picked one stays. */
export function stateOptions(
  runs: HostPipelineRun[],
  filter: RunsFilter
): { state: HostPipelineState; label: string }[] {
  const present = new Set(runs.map((run) => run.state));
  if (filter.state) present.add(filter.state);
  return STATE_ORDER.filter((state) => present.has(state)).map((state) => ({
    state,
    label: LOOKS[state].label,
  }));
}

/** The runs the list shows, newest first as the host gave them. */
export function shownRuns(runs: HostPipelineRun[], filter: RunsFilter): HostPipelineRun[] {
  return runs.filter(
    (run) =>
      (!filter.branch || run.ref === filter.branch) && (!filter.state || run.state === filter.state)
  );
}

/** Whether anything is picked, so a Clear is worth offering. */
export function isFiltered(filter: RunsFilter): boolean {
  return filter.branch !== null || filter.state !== null;
}

/**
 * What stands in for an empty list: the repository has no runs at all,
 * or none of its runs is on the branch and in the state picked. Null
 * when there are runs to show.
 */
export function emptyRuns(
  runs: HostPipelineRun[],
  filter: RunsFilter,
  host: PipelineHost
): { title: string; detail: string } | null {
  if (runs.length === 0) {
    return {
      title: 'No runs yet',
      detail:
        host === 'github'
          ? 'GitHub has no workflow runs for this repository. Set one up from Environments.'
          : 'Bitbucket has no pipeline runs for this repository. Set one up from Environments.',
    };
  }
  if (shownRuns(runs, filter).length > 0) return null;
  return { title: 'No runs match', detail: 'Pick another branch or state, or clear the filters.' };
}

/** "3 of 20 runs" when narrowed, "20 runs" when not. */
export function countLine(runs: HostPipelineRun[], filter: RunsFilter): string {
  const total = `${runs.length} run${runs.length === 1 ? '' : 's'}`;
  return isFiltered(filter) ? `${shownRuns(runs, filter).length} of ${total}` : total;
}

/**
 * A run's two lines: what it is about (its title, else its workflow's
 * name, else its number) and, under that, the workflow when the title
 * took the first line.
 */
export function runHeading(run: HostPipelineRun): { title: string; workflow: string | null } {
  if (run.title) return { title: run.title, workflow: run.name ?? null };
  return { title: run.name || `Run #${run.id}`, workflow: null };
}

/**
 * How long a run took ("4m 05s"), or for one still running how long it
 * has been going as of `now` — the time the runs were read, passed in
 * so the server and the browser draw the same words. Empty when neither
 * is known.
 */
export function durationText(run: HostPipelineRun, now: number): string {
  if (run.durationSeconds !== undefined) return formatDurationMs(run.durationSeconds * 1000);
  if (run.state !== 'running') return '';
  const started = Date.parse(run.startedAt);
  if (!Number.isFinite(started) || started > now) return '';
  return `running for ${formatDurationMs(now - started)}`;
}
