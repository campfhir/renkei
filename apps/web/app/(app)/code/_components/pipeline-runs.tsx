'use client';

/**
 * A code space's Actions tab (GitHub) or Pipelines tab (Bitbucket): the
 * newest runs across the whole repository, every branch, each with its
 * state, what it ran (the workflow and its title), the branch, who
 * started it, when and for how long, and a link to the run on the host.
 * The runs are read on the server with the viewer's own access and
 * streamed in behind a Suspense boundary (code-islands.tsx), the way the
 * README is; Refresh reads them again the same way. A branch and a state
 * narrow the list in the browser.
 *
 * Setting a pipeline up or changing one is the Environments tab's
 * (environments-page.tsx), which this links to. What the list shows and
 * what the filters leave is pipeline-runs.model.ts.
 */

import { useId, useReducer, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import ExternalLink from '@/components/external-link';
import LocalTime from '@/components/local-time';
import { LoadingLine } from '@/components/skeleton';
import { actionsUrl } from '@/lib/code/github-actions-urls';
import type { HostPipelineRun, HostPipelineState } from '@/lib/code/repo-host';
import Pill from './pill';
import { pipelinesUrl } from './pipelines-page.model';
import {
  branchOptions,
  countLine,
  durationText,
  emptyRuns,
  initialRunsFilter,
  isFiltered,
  runHeading,
  runStateLook,
  runsFilterReducer,
  shownRuns,
  stateOptions,
  type PipelineHost,
} from './pipeline-runs.model';
import { Button, Notice, buttonClass, fieldClass } from '@renkei/ui';

const sectionClass = 'rounded-lg border border-gray-200 p-4 dark:border-gray-800';

/** A run's state as a badge, the same on this tab and on a branch's Runs tab. */
export function RunPill({ state }: { state: HostPipelineState }) {
  const { tone, label } = runStateLook(state);
  return <Pill tone={tone}>{label}</Pill>;
}

/** The section's heading and the ways off it, the same while the runs are on their way. */
function Header({
  headingId,
  spaceId,
  host,
  repoFullName,
  children,
}: {
  headingId: string;
  spaceId: string;
  host: PipelineHost;
  repoFullName: string;
  children?: ReactNode;
}) {
  const onHost = host === 'github' ? actionsUrl(repoFullName) : pipelinesUrl(repoFullName);
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4">
      <div className="min-w-0 flex-1">
        <h2 id={headingId} className="text-sm font-semibold">
          Recent runs
        </h2>
        <p className="text-xs text-gray-500">
          The newest {host === 'github' ? 'workflow' : 'pipeline'} runs on every branch of{' '}
          <span className="break-all font-mono">{repoFullName}</span>, as{' '}
          {host === 'github' ? 'GitHub' : 'Bitbucket'} has them.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <Link href={`/code/${spaceId}?tab=environments`} className={buttonClass('secondary', 'sm')}>
          Set up in Environments
        </Link>
        {onHost ? (
          <ExternalLink href={onHost} className={buttonClass('quiet', 'sm')}>
            Open on {host === 'github' ? 'GitHub' : 'Bitbucket'}
          </ExternalLink>
        ) : null}
      </div>
    </div>
  );
}

export default function PipelineRuns({
  spaceId,
  host,
  repoFullName,
  runs,
  error,
  readAt,
}: {
  spaceId: string;
  host: PipelineHost;
  repoFullName: string;
  /** Newest first, as the host listed them. */
  runs: HostPipelineRun[];
  /** The host's refusal, when it would not list them. */
  error: string | null;
  /** When the runs were read, which a running run's time is measured to. */
  readAt: number;
}) {
  const headingId = useId();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [filter, dispatch] = useReducer(runsFilterReducer, initialRunsFilter);
  const shown = shownRuns(runs, filter);
  const empty = emptyRuns(runs, filter, host);

  return (
    <section className={`${sectionClass} space-y-3`} aria-labelledby={headingId}>
      <Header headingId={headingId} spaceId={spaceId} host={host} repoFullName={repoFullName}>
        <Button
          variant="secondary"
          size="sm"
          disabled={refreshing}
          onClick={() => startRefresh(() => router.refresh())}
        >
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </Button>
      </Header>

      {error ? (
        <Notice tone="error">
          {host === 'github' ? 'GitHub' : 'Bitbucket'} would not list the runs: {error}
        </Notice>
      ) : (
        <>
          {runs.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Branch"
                value={filter.branch ?? ''}
                onChange={(event) => dispatch({ type: 'branch', branch: event.target.value })}
                className={`${fieldClass('sm', true)} max-w-full`}
              >
                <option value="">All branches</option>
                {branchOptions(runs, filter).map((branch) => (
                  <option key={branch} value={branch}>
                    {branch}
                  </option>
                ))}
              </select>
              <select
                aria-label="State"
                value={filter.state ?? ''}
                onChange={(event) =>
                  dispatch({
                    type: 'state',
                    state:
                      stateOptions(runs, filter).find(
                        (option) => option.state === event.target.value
                      )?.state ?? null,
                  })
                }
                className={fieldClass('sm', true)}
              >
                <option value="">All states</option>
                {stateOptions(runs, filter).map((option) => (
                  <option key={option.state} value={option.state}>
                    {option.label}
                  </option>
                ))}
              </select>
              {isFiltered(filter) ? (
                <Button variant="quiet" size="sm" onClick={() => dispatch({ type: 'cleared' })}>
                  Clear
                </Button>
              ) : null}
              <span className="ml-auto text-xs text-gray-500" aria-live="polite">
                {countLine(runs, filter)}
              </span>
            </div>
          ) : null}

          {empty ? (
            <div className="py-6 text-center">
              <p className="text-sm font-medium">{empty.title}</p>
              <p className="mt-1 text-xs text-gray-500">{empty.detail}</p>
            </div>
          ) : (
            <ul
              aria-label="Runs"
              className="divide-y divide-gray-200 dark:divide-gray-800"
              aria-busy={refreshing || undefined}
            >
              {shown.map((run) => (
                <RunRow key={run.id} run={run} readAt={readAt} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** One run: its state, what it ran and, under that, where, by whom, when and how long. */
function RunRow({ run, readAt }: { run: HostPipelineRun; readAt: number }) {
  const { title, workflow } = runHeading(run);
  const took = durationText(run, readAt);
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span className="mt-0.5 w-16 shrink-0">
        <RunPill state={run.state} />
      </span>
      <div className="min-w-0 flex-1">
        <ExternalLink
          href={run.url}
          className="block truncate text-sm font-medium hover:underline"
          title={title}
        >
          {title}
        </ExternalLink>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-500">
          {workflow ? <span>{workflow}</span> : null}
          {run.ref ? (
            <span
              className="max-w-[14rem] truncate font-mono text-gray-700 dark:text-gray-300"
              title={run.ref}
            >
              {run.ref}
            </span>
          ) : null}
          {run.actor ? <span>by {run.actor}</span> : null}
          {run.startedAt ? <LocalTime at={run.startedAt} /> : null}
          {took ? <span>{took}</span> : null}
        </div>
      </div>
    </li>
  );
}

/** The tab while the host answers: the heading and its links are known already. */
export function PipelineRunsSkeleton({
  spaceId,
  host,
  repoFullName,
}: {
  spaceId: string;
  host: PipelineHost;
  repoFullName: string;
}) {
  const headingId = useId();
  return (
    <section className={`${sectionClass} space-y-3`} aria-labelledby={headingId} aria-busy="true">
      <Header headingId={headingId} spaceId={spaceId} host={host} repoFullName={repoFullName} />
      <LoadingLine size="xs" label="Reading the runs…" />
    </section>
  );
}
