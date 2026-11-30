/**
 * Human wording and color for a Salesforce admin change request's state and
 * its validation (lib/salesforce-admin/change-requests.ts) — the Jira admin
 * pill's shape.
 */

import type { ChangeRequestState, Validation } from '@/lib/salesforce-admin/change-requests';
import { badgeShapeClass, badgeToneClass } from '@renkei/ui';

const LABELS: Record<ChangeRequestState, string> = {
  pending: 'Waiting for review',
  queued: 'Approved · queued',
  applying: 'Deploying',
  applied: 'Applied',
  // Deployed, and a later step (a permission grant) did not finish.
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
      return badgeToneClass();
  }
}

export function ChangeStatePill({ state }: { state: ChangeRequestState }) {
  return (
    <span data-testid="change-state" className={`${badgeShapeClass()} ${tone(state)} shrink-0`}>
      {LABELS[state]}
    </span>
  );
}

export type ValidationState = 'passed' | 'checked' | 'failed' | 'running' | 'error' | 'none';

export function validationState(validation: Validation | null): ValidationState {
  if (!validation) return 'none';
  if ('error' in validation) return 'error';
  if (!validation.done) return 'running';
  // A change that is data only has no deploy for Salesforce to dry-run:
  // the proposal checked every name and id against the org instead.
  if (validation.success) return validation.deployId ? 'passed' : 'checked';
  return 'failed';
}

const VALIDATION_LABELS: Record<ValidationState, string> = {
  passed: 'Validated by Salesforce',
  checked: 'Checked against the org',
  failed: 'Validation failed',
  running: 'Validating…',
  error: 'Could not validate',
  none: 'Not validated',
};

export function ValidationPill({ validation }: { validation: Validation | null }) {
  const state = validationState(validation);
  const color =
    state === 'passed' || state === 'checked'
      ? badgeToneClass('green')
      : state === 'running'
        ? badgeToneClass('blue')
        : badgeToneClass('red');
  return (
    <span data-testid="validation-state" className={`${badgeShapeClass()} ${color} shrink-0`}>
      {VALIDATION_LABELS[state]}
    </span>
  );
}
