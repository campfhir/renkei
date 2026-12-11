/**
 * Human wording for run records. The database speaks in stable machine
 * strings (`step_failed`, `not-found`); pages render THESE labels instead —
 * built once here so the owner list, admin list, run timeline, and the
 * overview's recent-runs section all say the same thing.
 *
 * Pure data + string functions: importable from server and client alike.
 */

import { GENERIC_FAILURES, OTHER_FAILURE, CURATED_OUTCOMES } from '@/lib/mcp-tools/outcomes';

const STATUS_LABELS: Record<string, string> = {
  // The words a person uses for a colleague's work, not a job queue's.
  queued: 'Up next',
  running: 'Working',
  succeeded: 'Done',
  failed: 'Failed',
  canceled: 'Canceled',
  // A graceful early end — a step statically configured to stop here (on
  // success or a declared skip), or a failure the owner marked benign.
  // Deliberately not a failure and not a plain success.
  // To the person it looked at what came in and found no task in it.
  stopped: 'Nothing to do',
  // Parked behind an approval card in Notifications — the run continues
  // when the owner acts (or its wait ceiling routes the timeout path).
  waiting: 'Waiting for you',
  // An attempt an owner's resume set aside: it failed, the run was picked
  // back up at that step with a fresh budget, and this row is the record
  // of what the retry is recovering from. Attempt-only — a run is never
  // 'retired'.
  retired: 'Set aside',
};

/**
 * Canceled runs whose error kind IS the story: halted while stuck
 * (force-halt.ts), by the owner side or by an operator alike. Their pill
 * names that itself — "Halted", not "Canceled" with a note under it — so a
 * list of runs tells a halted run from one somebody stopped at a glance.
 */
const CANCELED_AS: Record<string, string> = {
  force_halted: 'Halted',
};

function canceledAs(status: string, errorKind?: string | null): string | null {
  return status === 'canceled' && errorKind ? (CANCELED_AS[errorKind] ?? null) : null;
}

/** Title-case label for a run or attempt status; unknown values capitalize. */
export function statusLabel(status: string, errorKind?: string | null): string {
  // A run parked for its owner's sign-in waits on nothing the owner can
  // click: say what it waits for instead of "Waiting for you".
  if (status === 'waiting' && errorKind === 'needs-sign-in') return 'Paused: sign in';
  // Nor does one that asked a teammate and waits for its answer.
  if (status === 'waiting' && errorKind === 'awaiting-teammate') return 'Waiting for a teammate';
  const named = canceledAs(status, errorKind);
  if (named) return named;
  return (
    STATUS_LABELS[status] ?? (status ? status.charAt(0).toUpperCase() + status.slice(1) : status)
  );
}

/**
 * Statuses a run can still leave on its own — mirrors RUN_STATUSES in
 * runs-view.ts minus the terminal ones. Duplicated as a literal here,
 * rather than imported, because runs-view.ts pulls in kysely and
 * `@renkei/db` to run its queries — neither of which may reach the client
 * bundle that also needs this check (the run page's live view, deciding
 * whether to keep listening for more updates).
 */
const UNSETTLED_RUN_STATUSES = new Set(['queued', 'running', 'waiting']);

/**
 * Which colour a status pill takes: its status, or 'halted' for a run
 * halted while stuck (its pill reads Halted).
 */
export function statusTone(status: string, errorKind?: string | null): string {
  return canceledAs(status, errorKind) ? 'halted' : status;
}

/**
 * The line a runs list shows under a run's pill: why it failed, or null
 * when there is nothing to add — no error, or a pill that already says it.
 */
export function statusNote(status: string, errorKind?: string | null): string | null {
  if (!errorKind || canceledAs(status, errorKind)) return null;
  return errorSummary(errorKind);
}

/** True once a run can never change again — nothing left for a live view to catch. */
export function isRunSettled(status: string): boolean {
  return !UNSETTLED_RUN_STATUSES.has(status);
}

/**
 * One phrase for why a run failed. `llm_rate_limit` and `guard` are in the
 * migration's taxonomy though today's engine never writes them — cheap
 * insurance; `step_failed` is what runs from before agents became
 * instructions recorded. Unknown kinds pass through raw: never hide a
 * truth we can't translate.
 */
export function errorSummary(errorKind: string): string {
  switch (errorKind) {
    case 'agent_failed':
      return 'The bot could not reach its goal';
    case 'step_failed':
      return 'A step failed';
    case 'config':
      return 'Setup problem';
    case 'timeout':
      return 'Used its active time';
    case 'budget':
      return 'Used its tool-call budget';
    case 'converted':
      return 'Canceled when the bot moved to instructions';
    case 'llm_auth':
      return 'AI model sign-in problem';
    case 'llm_error':
      return 'AI model error';
    case 'llm_rate_limit':
      return 'AI model was busy';
    case 'guard':
      return 'Stopped by a safety guard';
    // Parked: the owner's encryption key is not available to their agents
    // (docs/delegate-key-design.md); their next sign-in re-queues the run.
    case 'needs-sign-in':
      return 'Paused until you sign in';
    // Parked on the answer of a bot it handed part of the task to; the
    // pill says so, and the run goes on when that bot has answered.
    case 'awaiting-teammate':
      return 'Waiting for a teammate’s answer';
    // Closed out from under a stuck run (force-halt.ts): by its owner or a
    // grantee from the run pages, or by an operator from admin oversight.
    case 'force_halted':
      return 'Halted while stuck';
    default:
      return errorKind;
  }
}

/**
 * Codes are stable identifiers by contract (outcomes.ts header), and the
 * few codes shared across curated tools carry interchangeable wording, so
 * a flat last-write-wins map is safe.
 */
const OUTCOME_CODE_LABELS: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const failure of [...GENERIC_FAILURES, OTHER_FAILURE]) {
    map.set(failure.code, failure.label);
  }
  for (const outcomes of Object.values(CURATED_OUTCOMES)) {
    for (const failure of outcomes.failures) {
      map.set(failure.code, failure.label);
    }
  }
  return map;
})();

/** Human label for an attempt's outcome code; unknown codes pass through. */
export function outcomeCodeLabel(code: string): string {
  return OUTCOME_CODE_LABELS.get(code) ?? code;
}
