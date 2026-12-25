/**
 * What a tool script may do and what comes of it — the rules behind
 * `execute_tools` (execute-tools.ts), with no sandbox and no database.
 *
 * A script is the chat's model calling the chat's own tools from a
 * program instead of one at a time, so it may call what the turn offers
 * and nothing more, under the turn's own layers (tool-decision.ts). The
 * one difference is that nobody can be asked in the middle of a program:
 * a script's calls are decided as a code space's Auto mode decides them —
 * a read runs, an act runs unless the person holds it as high risk — and
 * a call that would wait for the person is refused instead, with a line
 * telling the model to make that call itself, in the open, where the
 * card is. Blocked stays blocked; the organization's locked tools never
 * run from a script.
 *
 * Some tools are no use to a program whatever the layers say: one that
 * draws a card or asks a form (there is no thread inside a script), one
 * that hands work to a bot or a helper, one that ends the turn.
 */

import type { LlmMessage } from '@renkei/agent-llm';
import { scriptDuration, type ScriptTally } from '@renkei/connector-sandbox';
import { decideTool, type ToolKind, type ToolLayers } from './tool-decision';

// What a script's calls come to and what the model reads back are shared
// with a bot's scripts (apps/worker-agents): @renkei/connector-sandbox's
// tool-script-report.ts.
export {
  SCRIPT_ANSWER_MAX_CHARS,
  SCRIPT_DATA_MAX_CHARS,
  SCRIPT_RECORD_MAX_CALLS,
  SCRIPT_REPORT_MAX_CHARS,
  SCRIPT_REPORT_MAX_FAILURES,
  emptyTally,
  refusedAnswer,
  scriptAnswerOf,
  scriptFailed,
  scriptReport,
  scriptUnsafeToRepeat,
  stepsKept,
  tallyCall,
  tallyStep,
  type ScriptAnswer,
  type ScriptCallRecord,
  type ScriptOutcome,
  type ScriptStepRecord,
  type ScriptStop,
  type ScriptTally,
} from '@renkei/connector-sandbox';

/** A short line for the person on what the script is for; the card's title. */
export const SCRIPT_SUMMARY_MAX_CHARS = 200;
/** Calls one script has in flight at once; the rest wait their turn. */
export const SCRIPT_CONCURRENCY = 4;

const PREVIEW_SUFFIX = '_preview';

/** What the turn offers, as far as a script's calls are decided. */
export interface ScriptSurface {
  /** Every tool the turn may call, with whether it only reads. */
  kinds: ReadonlyMap<string, ToolKind>;
  /** Tools that make no sense from a program: cards, forms, delegations, the script tool itself. */
  unscriptable: ReadonlySet<string>;
  /** The turn's layers, decided as Auto mode decides them. */
  layers: ToolLayers;
  /** Tools the turn goes without (a temporary chat's memory), each with what to say. */
  unavailable?: Pick<ReadonlyMap<string, string>, 'has' | 'get'>;
}

export type ScriptCallDecision = { run: true; kind: ToolKind } | { run: false; why: string };

/** Whether a script's call to `name` runs, and what the script is told when it does not. */
export function decideScriptCall(surface: ScriptSurface, name: string): ScriptCallDecision {
  const kind = surface.kinds.get(name);
  if (kind === undefined) {
    return {
      run: false,
      why: `There is no tool ${name} in this chat. A script calls the tools this chat has, by their exact names.`,
    };
  }
  if (surface.unscriptable.has(name) || name.endsWith(PREVIEW_SUFFIX)) {
    return {
      run: false,
      why: `${name} cannot be called from a script: it shows the person something or hands work on. Call it yourself, outside the script.`,
    };
  }
  if (surface.unavailable?.has(name)) {
    return { run: false, why: surface.unavailable.get(name) ?? `${name} is not available here.` };
  }
  const decision = decideTool(surface.layers, name, kind);
  if (decision === 'refuse') return { run: false, why: `The person has blocked ${name}.` };
  if (decision === 'ask') {
    return {
      run: false,
      why: `${name} needs the person's permission, and a script cannot ask. Call it yourself, outside the script, so they can be asked.`,
    };
  }
  return { run: true, kind };
}

/**
 * The run as a transcript the thread can show step by step
 * (subagent-runs.ts): the latest calls the script made and what each was
 * told, in the order they were answered. Never read back into a model's
 * context.
 */
export function scriptTranscript(toolUseId: string, tally: ScriptTally): LlmMessage[] {
  return tally.recent.flatMap((call): LlmMessage[] => {
    const id = `${toolUseId}:${call.id}`;
    return [
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id, name: call.tool, input: call.args }],
      },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            toolUseId: id,
            content: call.answer.text,
            ...(call.answer.isError ? { isError: true } : {}),
            durationMs: call.durationMs,
          },
        ],
      },
    ];
  });
}

/**
 * How long one run may take. A script the reply waits on has what the
 * turn can spare; one sent to the background, on a task, has the day.
 */
export function scriptTimeLimit(
  asked: unknown,
  background: boolean,
  limits: { defaultMs: number; inTurnMaxMs: number; maxMs: number }
): { ok: true; timeoutMs: number } | { ok: false; message: string } {
  const wanted =
    typeof asked === 'number' && Number.isFinite(asked) && asked > 0
      ? Math.floor(asked * 1000)
      : limits.defaultMs;
  if (background) return { ok: true, timeoutMs: Math.min(wanted, limits.maxMs) };
  if (wanted <= limits.inTurnMaxMs) return { ok: true, timeoutMs: wanted };
  return {
    ok: false,
    message:
      `A script this reply waits on may run ${scriptDuration(limits.inTurnMaxMs)}. For longer (up to ` +
      `${scriptDuration(limits.maxMs)}), create a task with chat_task_create and pass its number as task_id with background: true: ` +
      'the script then works on while you carry on, and its result completes the task.',
  };
}

/** The line the person reads for the script, from the model's own words for it. */
export function scriptSummaryOf(input: unknown): string {
  const line = typeof input === 'string' ? input.replace(/\s+/g, ' ').trim() : '';
  return line.length <= SCRIPT_SUMMARY_MAX_CHARS
    ? line
    : `${line.slice(0, SCRIPT_SUMMARY_MAX_CHARS - 1)}…`;
}
