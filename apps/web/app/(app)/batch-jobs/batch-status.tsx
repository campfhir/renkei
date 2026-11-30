import { badgeShapeClass, badgeToneClass } from '@renkei/ui';

/**
 * Human wording and color for batch_jobs/batch_job_items statuses — the
 * batch-jobs twin of @/lib/agents/run-labels.ts and the agents run
 * timeline's StatusPill. Covers both a batch's own statuses (queued,
 * discovering, running, succeeded, partial, failed, canceled — see
 * docs/batch-jobs-design.md) and an item's (pending, processing,
 * succeeded, failed) in one map since neither set collides.
 */

const STATUS_LABELS: Record<string, string> = {
  queued: 'Queued',
  discovering: 'Discovering',
  running: 'Running',
  pending: 'Pending',
  processing: 'Processing',
  succeeded: 'Succeeded',
  // An item an earlier batch already processed — deliberately not run.
  skipped: 'Skipped',
  // A batch that finished with a mix of successes and failures — neither
  // the green of a clean run nor the red of a total loss.
  partial: 'Partially succeeded',
  failed: 'Failed',
  canceled: 'Canceled',
};

export function batchStatusLabel(status: string): string {
  return (
    STATUS_LABELS[status] ?? (status ? status.charAt(0).toUpperCase() + status.slice(1) : status)
  );
}

function statusTone(status: string): string {
  switch (status) {
    case 'succeeded':
      return badgeToneClass('green');
    case 'partial':
      return badgeToneClass('amber');
    case 'failed':
      return badgeToneClass('red');
    case 'running':
    case 'discovering':
    case 'processing':
      return badgeToneClass('blue');
    default:
      // queued, pending, canceled
      return badgeToneClass();
  }
}

export function BatchStatusPill({ status }: { status: string }) {
  return (
    <span className={`${badgeShapeClass()} ${statusTone(status)}`}>{batchStatusLabel(status)}</span>
  );
}

/** "12/40 (11 ok, 1 failed)", or "discovering…" before totals are known. */
export function batchProgress(batch: {
  total: number | null;
  succeeded: number;
  failed: number;
  skipped?: number;
}): string {
  if (batch.total === null) return 'discovering…';
  const skipped = batch.skipped ?? 0;
  const done = batch.succeeded + batch.failed + skipped;
  const skippedPart = skipped > 0 ? `, ${skipped} skipped` : '';
  return `${done}/${batch.total} (${batch.succeeded} ok, ${batch.failed} failed${skippedPart})`;
}
