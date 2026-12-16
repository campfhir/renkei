import React from 'react';
import Link from 'next/link';
import {
  executionResultView,
  pauseOutcomeWording,
  proposedActions,
  questionFormFrom,
  relatedExcerpts,
} from './cards.model';
import { Icon, ICONS } from '@/components/icons';
import ExternalLink from '@/components/external-link';
import ProposedCall from '@/components/proposed-call';
import CardActions from './card-actions';
import ApprovalActions from './approval-actions';
import QuestionActions from './question-actions';
import ArchiveAction from './archive-action';
import { badgeToneClass } from '@renkei/ui';

export interface ActionableItemRow {
  id: string;
  source: string;
  kind: string;
  status: string;
  title: string;
  summary: string;
  evidence: unknown;
  result: unknown;
  suggested_action: unknown;
  run_id: string | null;
  agent_id: string | null;
  archived_at: Date | null;
  agent_name: string | null;
}

/**
 * invariant: archiving hides a card, it never deletes one: the audit trail
 * stays in full behind "Show archived". Dismissing archives in the same
 * stroke; executed and failed cards stay until archived by hand.
 *
 * invariant: (migration 041) a card with no owner is tenant-wide; an owned
 * card (a user's or their agent's, over MCP) appears only on that owner's
 * feed.
 *
 * why: renders one page of already-fetched rows. The query lives in the
 * server page beside the pager, which needs the same "is there another
 * page?" answer the query produces.
 */
export default function ActionableCards({
  items,
  showArchived = false,
}: {
  items: ActionableItemRow[];
  /**
   * security: every decision on these cards requires the card's
   * owner_subject to match this (server-side).
   */
  subject: string;
  showArchived?: boolean;
}): React.ReactNode {
  if (items.length === 0) {
    return (
      <p className="text-sm text-gray-600 dark:text-gray-400">
        {showArchived ? 'Nothing here yet.' : 'Nothing suggested yet.'}
      </p>
    );
  }

  const cards: React.ReactNode[] = [];
  for (const item of items) {
    const isPause = item.kind === 'approval' || item.kind === 'question';
    cards.push(
      <div
        key={item.id}
        role="article"
        aria-label={item.title}
        className={`rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-950 ${
          item.archived_at !== null ? 'opacity-70' : ''
        }`}
      >
        <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-baseline sm:justify-between sm:gap-x-4">
          <strong className="min-w-0 break-words">
            {isPause && item.status === 'suggested' ? (
              <PauseKindChip kind={item.kind === 'question' ? 'question' : 'approval'} />
            ) : null}
            {item.title}
          </strong>
          <span className="text-sm text-gray-500 dark:text-gray-400 sm:whitespace-nowrap">
            {item.agent_name ? `via ${item.agent_name}` : item.source} · {item.status}
            {item.archived_at !== null && ' · archived'}
          </span>
        </div>
        <p className="my-2 whitespace-pre-wrap break-words text-sm">{item.summary}</p>

        <RelatedEvidence evidence={item.evidence} />

        {item.kind === 'approval' && <ProposedBatch suggestedAction={item.suggested_action} />}

        {isPause && item.run_id && item.agent_id ? (
          <p className="mb-2 text-sm">
            <Link
              href={`/agents/${item.agent_id}/runs/${item.run_id}`}
              className="text-blue-600 hover:underline dark:text-blue-400"
            >
              View the paused task →
            </Link>
          </p>
        ) : null}

        {item.status === 'suggested' &&
          (item.kind === 'approval' ? (
            // why: no dismiss here. Declining is the "no", and doing nothing
            // lets the wait treat it as not accepted.
            <ApprovalActions itemId={item.id} />
          ) : item.kind === 'question' ? (
            <QuestionActions itemId={item.id} form={questionFormFrom(item.suggested_action)} />
          ) : (
            <CardActions itemId={item.id} dismissOnly={item.kind === 'info'} />
          ))}

        {isPause && item.status !== 'suggested' && (
          <PauseOutcome
            kind={item.kind === 'question' ? 'question' : 'approval'}
            status={item.status}
            result={item.result}
          />
        )}
        {item.status === 'executed' && <ExecutionResult result={item.result} />}
        {item.status === 'failed' && <ExecutionResult result={item.result} failed />}

        {item.status !== 'suggested' && !isPause && (
          <ArchiveAction itemId={item.id} archived={item.archived_at !== null} />
        )}
      </div>
    );
  }

  return <div className="space-y-4">{cards}</div>;
}

/**
 * invariant: accepting (ApprovalActions) accepts every action, in this
 * order. Nothing runs from here: a separate executor makes the calls and
 * reports each outcome back to the agent.
 */
function ProposedBatch({ suggestedAction }: { suggestedAction: unknown }): React.ReactNode {
  const actions = proposedActions(suggestedAction);
  if (actions.length === 0) return null;
  return (
    <ol aria-label="Proposed actions" className="my-2 space-y-2">
      {actions.map((action, index) => (
        <li
          key={`${index}-${action.tool}`}
          className="rounded-md border border-gray-200 bg-gray-50 p-3 text-sm dark:border-gray-800 dark:bg-gray-900"
        >
          <p className="font-medium">
            <span className="mr-1.5 text-gray-500">{index + 1}.</span>
            {action.label}
          </p>
          <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-gray-600 dark:text-gray-400">
            {action.reason}
          </p>
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-blue-600 hover:underline dark:text-blue-400">
              Details
            </summary>
            <div className="mt-1 text-sm" aria-label={`${action.label} arguments`}>
              <ProposedCall call={action.call} />
            </div>
          </details>
        </li>
      ))}
    </ol>
  );
}

/**
 * why: an approval wants a verdict on an act already specified; a question
 * wants a fact the agent could not determine. In a feed they were
 * indistinguishable until you scrolled to the controls, and someone
 * triaging six cards decides in what order to open them from this line.
 *
 * why: only on an undecided card. A decided one renders its outcome
 * underneath, and a "needs your answer" chip above that would be stale.
 */
function PauseKindChip({ kind }: { kind: 'approval' | 'question' }): React.ReactNode {
  const asking = kind === 'question';
  return (
    <span
      className={`mr-2 inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 align-middle text-xs font-medium ${
        asking ? badgeToneClass('amber') : badgeToneClass('blue')
      }`}
    >
      <Icon path={asking ? ICONS.question : ICONS.approval} className="h-3.5 w-3.5" />
      {asking ? 'Answer needed' : 'Go-ahead needed'}
    </span>
  );
}

function PauseOutcome({
  kind,
  status,
  result,
}: {
  kind: 'approval' | 'question';
  status: string;
  result: unknown;
}): React.ReactNode {
  const wording = pauseOutcomeWording(kind, status, result);
  return (
    <p className="whitespace-pre-wrap break-words text-sm text-gray-600 dark:text-gray-400">
      {wording}
    </p>
  );
}

/**
 * security: the excerpts were already cleared through the live ACL gate
 * for the reporting user at enrichment time.
 */
function RelatedEvidence({ evidence }: { evidence: unknown }): React.ReactNode {
  const excerpts = relatedExcerpts(evidence);
  if (excerpts.length === 0) return null;

  return (
    <div className="my-2 rounded-md bg-gray-100 p-2 dark:bg-gray-900">
      <strong className="text-xs">Similar prior discussion</strong>
      <ul className="ml-4 mt-1 list-disc text-xs text-gray-600 dark:text-gray-400">
        {excerpts.map((excerpt, index) => (
          <li key={index} className="break-words">
            {excerpt}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ExecutionResult({
  result,
  failed = false,
}: {
  result: unknown;
  failed?: boolean;
}): React.ReactNode {
  const view = executionResultView(result, failed);
  if (view === null) return null;
  if (view.kind === 'failed') {
    return <p className="text-sm text-red-700 dark:text-red-300">Failed: {view.message}</p>;
  }
  return (
    <p className="text-sm">
      Created{' '}
      <ExternalLink
        href={view.url}
        className="text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
      >
        {view.issueKey}
      </ExternalLink>
    </p>
  );
}
