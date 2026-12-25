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
import type { McpToolResult } from '@renkei/mcp-client';
import { decideTool, type ToolKind, type ToolLayers } from './tool-decision';

/** A short line for the person on what the script is for; the card's title. */
export const SCRIPT_SUMMARY_MAX_CHARS = 200;
/** One tool's text as the script sees it; a script that needs more reads less at a time. */
export const SCRIPT_ANSWER_MAX_CHARS = 200_000;
/** A tool's structured answer past this many characters of JSON is left out, and the text says so. */
export const SCRIPT_DATA_MAX_CHARS = 400_000;
/** What the model reads back of one script: its return value and what it printed. */
export const SCRIPT_REPORT_MAX_CHARS = 30_000;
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

/** What a tool answered, as the script sees it (@renkei/connector-sandbox's ToolScriptAnswer). */
export interface ScriptAnswer {
  text: string;
  data: unknown;
  isError: boolean;
}

export function refusedAnswer(why: string): ScriptAnswer {
  return { text: why, data: null, isError: true };
}

function textOf(result: McpToolResult): string {
  return result.content
    .flatMap((block) => (typeof block.text === 'string' ? [block.text] : []))
    .join('\n');
}

/** Text that is a JSON object or list, read; anything else is not data. */
function jsonOf(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

/**
 * A tool's result as a script reads it: its text, and as `data` its
 * structured answer when it has one, else its text read as JSON when it
 * is that. Both are bounded — a script holds results in memory and sends
 * them over a pipe — and a cut says it was cut.
 */
export function scriptAnswerOf(result: McpToolResult): ScriptAnswer {
  const full = textOf(result);
  const cut = full.length > SCRIPT_ANSWER_MAX_CHARS;
  const text = cut
    ? `${full.slice(0, SCRIPT_ANSWER_MAX_CHARS)}\n[cut: ${full.length - SCRIPT_ANSWER_MAX_CHARS} more characters; ask for less at a time]`
    : full;
  const structured =
    typeof result.structuredContent === 'object' && result.structuredContent !== null
      ? result.structuredContent
      : cut
        ? null
        : jsonOf(full);
  const data =
    structured !== null && JSON.stringify(structured).length > SCRIPT_DATA_MAX_CHARS
      ? null
      : structured;
  return { text, data, isError: result.isError === true };
}

/** One call a script made, as the record of the run keeps it. */
export interface ScriptCallRecord {
  id: number;
  tool: string;
  args: Record<string, unknown>;
  answer: ScriptAnswer;
  /** Refused before it ran: the tool was never called. */
  refused: boolean;
  durationMs: number;
}

/** How a script ended, as the sandbox reports it. */
export interface ScriptOutcome {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  interrupted: boolean;
  truncated: boolean;
  timeoutMs: number;
  /** What the script returned; absent when it returned nothing. */
  returned?: unknown;
}

export function scriptFailed(outcome: ScriptOutcome): boolean {
  return outcome.exitCode !== 0 || outcome.timedOut || outcome.interrupted;
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.4);
  const tail = max - head;
  return `${text.slice(0, head)}\n[... ${text.length - max} characters omitted ...]\n${text.slice(text.length - tail)}`;
}

function countsLine(calls: readonly ScriptCallRecord[]): string {
  const ran = new Map<string, number>();
  for (const call of calls) {
    if (!call.refused) ran.set(call.tool, (ran.get(call.tool) ?? 0) + 1);
  }
  const refused = [...new Set(calls.filter((call) => call.refused).map((call) => call.tool))];
  const failed = calls.filter((call) => !call.refused && call.answer.isError).length;
  const parts = [...ran].map(([tool, count]) => (count === 1 ? tool : `${tool} ×${count}`));
  return [
    parts.length ? `Tool calls made: ${parts.join(', ')}.` : 'No tool calls were made.',
    ...(failed ? [`${failed} of them failed.`] : []),
    ...(refused.length ? [`Not run from the script: ${refused.join(', ')}.`] : []),
  ].join(' ');
}

/**
 * What the model reads back: how the script ended, what it returned and
 * printed, and which tools it actually called — a script that acted has
 * acted even when it then threw, and the model must know which calls
 * went through before it tries anything again.
 */
export function scriptReport(outcome: ScriptOutcome, calls: readonly ScriptCallRecord[]): string {
  const status = outcome.timedOut
    ? `The script was stopped at its ${Math.round(outcome.timeoutMs / 1000)}s limit.`
    : outcome.interrupted
      ? 'The script was stopped before it finished.'
      : outcome.exitCode === 0
        ? 'The script finished.'
        : 'The script failed.';
  const sections = [`${status} ${countsLine(calls)}`];
  if (outcome.returned !== undefined) {
    const value =
      typeof outcome.returned === 'string'
        ? outcome.returned
        : JSON.stringify(outcome.returned, null, 2);
    sections.push(`Returned:\n${value}`);
  }
  if (outcome.stdout.trim()) sections.push(`Printed:\n${outcome.stdout.trimEnd()}`);
  if (outcome.stderr.trim() && scriptFailed(outcome)) {
    sections.push(`Error:\n${outcome.stderr.trimEnd()}`);
  }
  if (outcome.truncated) sections.push('Some of what it printed was cut.');
  return clip(sections.join('\n\n'), SCRIPT_REPORT_MAX_CHARS);
}

/** How much of one answer the kept record holds; the script saw all of it. */
const RECORD_ANSWER_MAX_CHARS = 4_000;

/**
 * The run as a transcript the thread can show step by step
 * (subagent-runs.ts): each call the script made and what it was told, in
 * the order they were answered. Never read back into a model's context.
 */
export function scriptTranscript(
  toolUseId: string,
  calls: readonly ScriptCallRecord[]
): LlmMessage[] {
  return calls.flatMap((call): LlmMessage[] => {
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
            content: clip(call.answer.text || '(no output)', RECORD_ANSWER_MAX_CHARS),
            ...(call.answer.isError ? { isError: true } : {}),
            durationMs: call.durationMs,
          },
        ],
      },
    ];
  });
}

/** The line the person reads for the script, from the model's own words for it. */
export function scriptSummaryOf(input: unknown): string {
  const line = typeof input === 'string' ? input.replace(/\s+/g, ' ').trim() : '';
  return line.length <= SCRIPT_SUMMARY_MAX_CHARS
    ? line
    : `${line.slice(0, SCRIPT_SUMMARY_MAX_CHARS - 1)}…`;
}
