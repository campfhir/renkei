/**
 * security: an agent's own token cannot reach a tool that changes a system.
 * The run stages those calls in one `stage_actions` batch, and a SEPARATE
 * executor (the agents worker's `actions` job, under its own token) runs an
 * accepted batch, so this path is the only way an act call happens.
 *
 * invariant: staging ends the agent's turn. The engine writes an
 * `agent_action_batches` row ('proposed') and raises ONE card for the whole
 * batch, or accepts it on the owner's behalf when the agent auto-accepts
 * and nothing requires a person (act-approval.ts). The executor runs the
 * actions in order, stops at the first failure, records each outcome on the
 * batch and hands the run back; the `stage_actions` call returns that
 * report.
 *
 * invariant: while the batch waits and runs, the run's active-time clock is
 * stopped: control is out of the agent's hands.
 *
 * invariant: pure. This is the shape both sides agree on.
 */

import { untrustedBlock } from './untrusted';
import { isRecord } from '@renkei/guards';

/** why: a batch is a plan, not a bulk job. */
export const MAX_STAGED_ACTIONS = 20;
/** why: room for one or two sentences. */
export const MAX_ACTION_REASON_CHARS = 500;

export const MAX_BATCH_SUMMARY_CHARS = 1_000;
/**
 * why: the same bound a direct read gets (TOOL_RESULT_CHARS,
 * run-prompts.ts). A staged call is often a read the agent needs whole: a
 * browser page is an act only because it drives a session, and at 4 000 a
 * segment page's field table was cut at its fifth row.
 */
export const ACTION_RESULT_CHARS = 30_000;
/**
 * why: twenty full results would be 600 000 characters in one tool result.
 * Past this the succeeded results share it evenly.
 */
export const ACTION_REPORT_CHARS = 120_000;

/** why: the cut says what was dropped, so a clipped result is never read as the whole. */
export function clipActionResult(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n… [truncated by the action executor: ${text.length - max} more characters were not kept; the tool returned more than this — narrow the call to see the rest]`;
}

export interface StagedAction {
  tool: string;
  args: Record<string, unknown>;
  /** invariant: in the agent's words; it is this action's line on the approval card. */
  reason: string;
}

/**
 * invariant: what each status means.
 * proposed  → waiting on a person (or about to be auto-accepted);
 * accepted  → queued for the executor;
 * declined / expired → never run, reported back as such;
 * executing → the executor has claimed it;
 * completed → every action has an outcome in `results` (some may have failed).
 */
export type ActionBatchStatus =
  'proposed' | 'accepted' | 'declined' | 'expired' | 'executing' | 'completed';

export type ActionOutcome = 'succeeded' | 'failed' | 'skipped';

export interface ActionResult {
  tool: string;
  outcome: ActionOutcome;
  /** invariant: the tool's reply (clipped), or why it failed or was skipped. */
  text: string;
  durationMs: number;
}

/**
 * vendor: models sometimes pass a nested array or object as its JSON text.
 * Read it rather than reject a batch that is otherwise well formed.
 */
function jsonIfString(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/**
 * why: the reason a call cannot be staged goes back to the model as the
 * tool's error, so it can correct itself.
 *
 * invariant: `stageable` is the set of act tools this run may propose: the
 * agent's own selection, minus the read tools it already calls directly.
 */
export function parseStagedActions(
  input: unknown,
  stageable: ReadonlySet<string>
): { summary: string; actions: StagedAction[] } | { error: string } {
  if (!isRecord(input)) return { error: 'stage_actions needs {summary, actions}.' };
  const summary = typeof input.summary === 'string' ? input.summary.trim() : '';
  if (!summary) return { error: 'stage_actions needs a summary of what the batch does.' };
  const list = jsonIfString(input.actions);
  if (!Array.isArray(list)) {
    return { error: 'stage_actions needs "actions" as an array of {tool, args, reason}.' };
  }
  if (list.length === 0) return { error: 'stage_actions needs at least one action.' };
  if (list.length > MAX_STAGED_ACTIONS) {
    return {
      error: `A batch holds at most ${MAX_STAGED_ACTIONS} actions — stage the first part, then the rest once you see how it went.`,
    };
  }
  const actions: StagedAction[] = [];
  for (const [index, entry] of list.entries()) {
    const at = `Action ${index + 1}`;
    if (!isRecord(entry)) return { error: `${at} must be {tool, args, reason}.` };
    const tool = typeof entry.tool === 'string' ? entry.tool.trim() : '';
    if (!tool) return { error: `${at} needs a tool name.` };
    if (!stageable.has(tool)) {
      return {
        error: `${at}: "${tool}" is not an action tool this bot can stage. Stageable tools: ${[...stageable].join(', ') || 'none'}.`,
      };
    }
    const args = entry.args === undefined ? {} : jsonIfString(entry.args);
    if (!isRecord(args)) return { error: `${at}: args must be an object.` };
    const reason = typeof entry.reason === 'string' ? entry.reason.trim() : '';
    if (!reason) return { error: `${at} needs a reason — the person accepting it reads it.` };
    actions.push({ tool, args, reason: reason.slice(0, MAX_ACTION_REASON_CHARS) });
  }
  return { summary: summary.slice(0, MAX_BATCH_SUMMARY_CHARS), actions };
}

export function isStagedAction(value: unknown): value is StagedAction {
  return (
    isRecord(value) &&
    typeof value.tool === 'string' &&
    isRecord(value.args) &&
    typeof value.reason === 'string'
  );
}

export function parseStoredActions(value: unknown): StagedAction[] {
  return Array.isArray(value) ? value.filter(isStagedAction) : [];
}

export function isActionResult(value: unknown): value is ActionResult {
  return (
    isRecord(value) &&
    typeof value.tool === 'string' &&
    (value.outcome === 'succeeded' || value.outcome === 'failed' || value.outcome === 'skipped') &&
    typeof value.text === 'string' &&
    typeof value.durationMs === 'number'
  );
}

export function parseStoredResults(value: unknown): ActionResult[] {
  return Array.isArray(value) ? value.filter(isActionResult) : [];
}

/**
 * security: tool replies are fenced as data (untrusted.ts) like any other
 * tool result.
 */
export function batchReportForAgent(input: {
  status: ActionBatchStatus;
  actions: readonly StagedAction[];
  results: readonly ActionResult[];
  /** invariant: 'auto' is auto-accept on the owner's behalf. */
  acceptedBy: 'person' | 'auto' | null;
  comment: string | null;
}): string {
  const comment = input.comment ? ` Their comment: ${input.comment}` : '';
  if (input.status === 'declined') {
    return `The owner declined this batch; none of its actions were made.${comment} Do not stage the same actions again unless the situation has changed.`;
  }
  if (input.status === 'expired') {
    return 'Nobody accepted this batch before it timed out; none of its actions were made.';
  }
  if (input.status !== 'completed') {
    return `The batch is ${input.status}; no outcome has been reported yet.`;
  }

  const succeeded = input.results.filter((result) => result.outcome === 'succeeded');
  const total = succeeded.reduce((sum, result) => sum + result.text.length, 0);
  const share =
    total > ACTION_REPORT_CHARS
      ? Math.floor(ACTION_REPORT_CHARS / Math.max(1, succeeded.length))
      : Infinity;
  const lines = input.actions.map((action, index) => {
    const result = input.results[index];
    if (!result) return `${index + 1}. ${action.tool}: no outcome recorded.`;
    const body =
      result.outcome === 'succeeded'
        ? untrustedBlock(`tool:${action.tool}`, clipActionResult(result.text, share))
        : result.text;
    return `${index + 1}. ${action.tool}: ${result.outcome}. ${body}`;
  });
  const failed = input.results.some((result) => result.outcome === 'failed');
  const who = input.acceptedBy === 'auto' ? 'accepted automatically' : 'accepted by the owner';
  return [
    `The batch was ${who} and executed${failed ? ' — it stopped at the first failure; later actions were skipped' : ''}.${comment}`,
    ...lines,
  ].join('\n');
}
