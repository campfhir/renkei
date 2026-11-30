/**
 * Human wording and color for a Jira admin change request's state — the
 * stored status plus the two read from the clock (expired, interrupted;
 * lib/jira-admin/change-requests.ts). The batch-jobs pill's shape.
 */

import type { ChangeRequestState } from '@/lib/jira-admin/change-requests';
import { badgeShapeClass, badgeToneClass } from '@renkei/ui';

const LABELS: Record<ChangeRequestState, string> = {
  pending: 'Waiting for review',
  queued: 'Approved · queued',
  applying: 'Applying',
  applied: 'Applied',
  // Some operations reached Jira before one failed — not the green of a
  // clean apply, nor the red of nothing done.
  partial: 'Partly applied',
  failed: 'Failed',
  cancelled: 'Cancelled',
  expired: 'Expired',
  interrupted: 'Interrupted',
};

function tone(state: ChangeRequestState): string {
  switch (state) {
    case 'applied':
      return badgeToneClass('green');
    case 'partial':
    case 'interrupted':
      return badgeToneClass('amber');
    case 'failed':
      return badgeToneClass('red');
    case 'pending':
    case 'queued':
    case 'applying':
      return badgeToneClass('blue');
    default:
      // cancelled, expired
      return badgeToneClass();
  }
}

export function changeStateLabel(state: ChangeRequestState): string {
  return LABELS[state];
}

export function ChangeStatePill({ state }: { state: ChangeRequestState }) {
  return (
    <span data-testid="change-state" className={`${badgeShapeClass()} ${tone(state)} shrink-0`}>
      {LABELS[state]}
    </span>
  );
}
