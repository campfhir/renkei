import type { ActionBatchView, RunDetail } from '@/lib/agents/runs-view';
import { formatDurationMs } from '@/lib/duration';

/**
 * invariant: in characters. Details longer than this render clamped behind a
 * "Show all" toggle.
 */
export const CLAMP_CHARS = 280;

export function clampOf(text: string): { preview: string; showAll: string } | null {
  if (text.length <= CLAMP_CHARS) return null;
  return {
    preview: `${text.slice(0, CLAMP_CHARS)}…`,
    showAll: `Show all (${text.length.toLocaleString()} characters)`,
  };
}

export function finishWording(finish: unknown): string | null {
  switch (finish) {
    case 'done':
      return 'Finished — the goal was met.';
    case 'nothing_to_do':
      return 'Finished — there was nothing to do for this input.';
    case 'failed':
      return 'Gave up — the bot could not reach its goal.';
    default:
      return null;
  }
}

/** example: "Proposed 2 changes". */
export function batchHeading(batch: Pick<ActionBatchView, 'actionCount'>): string {
  return `Proposed ${batch.actionCount} change${batch.actionCount === 1 ? '' : 's'}`;
}

export function batchVerdict(batch: Pick<ActionBatchView, 'status' | 'acceptedBy'>): string {
  switch (batch.status) {
    case 'proposed':
      return 'Waiting for your go-ahead.';
    case 'declined':
      return 'Declined — none of these were made.';
    case 'expired':
      return 'Nobody accepted it in time — none of these were made.';
    case 'accepted':
    case 'executing':
      return batch.acceptedBy === 'auto'
        ? 'Accepted automatically — being carried out.'
        : 'Accepted — being carried out.';
    case 'completed':
      return batch.acceptedBy === 'auto'
        ? 'Accepted automatically and carried out.'
        : 'Accepted and carried out.';
    default:
      return batch.status;
  }
}

export function reviewReasonWording(reason: string | null): string | null {
  switch (reason) {
    case 'high-risk':
      return 'Needed a person: it includes a high-risk action.';
    case 'policy':
      return 'Needed a person: your organization requires it for this task.';
    default:
      return null;
  }
}

/**
 * security: a batch whose turn this audience cannot see still shows at that
 * turn; its status is content-free.
 */
export function batchesByTurn(batches: ActionBatchView[]): Map<number, ActionBatchView[]> {
  const byTurn = new Map<number, ActionBatchView[]>();
  for (const batch of batches) {
    byTurn.set(batch.turn, [...(byTurn.get(batch.turn) ?? []), batch]);
  }
  return byTurn;
}

export function runTimesLine(
  run: Pick<RunDetail, 'attempts' | 'activeMs' | 'startedAt' | 'finishedAt'>
): string {
  const wallMs =
    run.startedAt && run.finishedAt
      ? new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()
      : null;
  const turns = run.attempts.length;
  return (
    `${turns} turn${turns === 1 ? '' : 's'} · active time ${formatDurationMs(run.activeMs)}` +
    (wallMs !== null ? ` · wall time ${formatDurationMs(wallMs)}` : '') +
    ' — time spent waiting on you is not counted against the task.'
  );
}

export function compactionHeading(through: number): string {
  return `${through === 1 ? 'Turn 1' : `Turns 1–${through}`} folded into notes to fit the model’s context`;
}
