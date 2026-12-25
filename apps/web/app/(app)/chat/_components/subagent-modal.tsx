'use client';

/**
 * A sub-agent's run, opened from its card in the thread: how far it got,
 * and the whole of it as a chat (subagent-chat.tsx) — the task, every
 * model reply and every tool call with its result, and its report. This
 * is the conversation the chat never carried (lib/chat/subagent-runs.ts):
 * kept for a person to read, never fed back to a model. While the run
 * is still going the page asks again every few seconds.
 */

import Modal from '@/components/modal';
import { LoadingLine } from '@/components/skeleton';
import { formatDurationMs } from '@/lib/duration';
import { useElapsedMs } from './use-elapsed';
import { useSubagentRun } from './use-subagent-run';
import SubagentChat from './subagent-chat';
import { canStop, showsStop, statusWord, stopLabel } from './subagent-modal.model';
import { badgeToneClass, buttonClass } from '@renkei/ui';

export default function SubagentModal({
  chatId,
  toolUseId,
  notStarted = false,
  isOwner = false,
  onClose,
}: {
  chatId: string;
  toolUseId: string;
  /**
   * The delegating call has no result yet and its turn is still going: a
   * call that acts runs after the ones before it, so its run row does not
   * exist until its turn comes. No record then means "not started", not
   * "not recorded".
   */
  notStarted?: boolean;
  /** The chat's owner may stop a sub-agent that is still working; a viewer only reads. */
  isOwner?: boolean;
  onClose: () => void;
}) {
  const { state, stop } = useSubagentRun({ chatId, toolUseId, notStarted, isOwner });
  const { run, error, queued } = state;

  // Counted from the run's own start to its finish, or to now while it works.
  const elapsedMs = useElapsedMs(
    run ? Date.parse(run.startedAt) : null,
    run?.finishedAt ? Date.parse(run.finishedAt) : null,
    run?.status === 'running'
  );

  return (
    <Modal title={run?.isScript ? 'Steps' : 'Helper bot'} onClose={onClose} size="wide">
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : !run && queued ? (
        <LoadingLine label="Waiting for this helper bot to start — it runs after the call before it…" />
      ) : !run ? (
        <LoadingLine label="Reading the helper bot’s run…" />
      ) : (
        <div className="flex max-h-[75vh] flex-col gap-3 text-sm">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
            <span
              className={`rounded-full px-1.5 py-0.5 font-medium ${
                run.status === 'running'
                  ? badgeToneClass('indigo')
                  : run.status === 'completed'
                    ? badgeToneClass('green')
                    : badgeToneClass('amber')
              }`}
            >
              {statusWord(run)}
            </span>
            {elapsedMs !== null ? (
              <span data-subagent-elapsed>
                {run.status === 'running' ? 'running for' : 'ran for'} {formatDurationMs(elapsedMs)}
              </span>
            ) : null}
            <span>
              {run.steps} of {run.maxSteps} model calls · {run.toolCalls} tool call
              {run.toolCalls === 1 ? '' : 's'}
            </span>
            <span>
              {run.usage.inputTokens.toLocaleString()} in /{' '}
              {run.usage.outputTokens.toLocaleString()} out tokens
            </span>
            {run.model ? (
              <span data-subagent-model title={`${run.model.provider} ${run.model.model}`}>
                on {run.model.label ?? run.model.model}
              </span>
            ) : null}
            {run.readOnly ? <span>read-only</span> : null}
            {run.error ? (
              <span className="text-amber-700 dark:text-amber-400">{run.error}</span>
            ) : null}
            {showsStop(state, isOwner) ? (
              <button
                type="button"
                data-subagent-stop
                onClick={() => void stop()}
                disabled={!canStop(state, isOwner)}
                className={`${buttonClass('danger', 'sm')} ml-auto`}
              >
                {stopLabel(state)}
              </button>
            ) : null}
          </p>
          {state.stopError ? (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              The helper bot was not stopped: {state.stopError}
            </p>
          ) : null}
          <SubagentChat run={run} />
        </div>
      )}
    </Modal>
  );
}
