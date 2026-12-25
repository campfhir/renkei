/**
 * What a tool script's calls come to, and what the model that wrote it
 * reads back — shared by a chat's `execute_tools` (apps/web,
 * lib/chat/execute-tools.ts) and a bot's (apps/worker-agents). Pure: no
 * sandbox, no database.
 *
 * A script may run for hours and call thousands of times, so everything
 * kept of it is bounded: the counts of all its calls, the first failures
 * in the tools' own words, the latest calls themselves. And however it
 * ended — finished, failed, stopped — the report says which calls were
 * made and what went wrong, because a script that acted has acted.
 */

import type { ToolScriptAnswer, ToolScriptStep, ToolScriptStop } from './tool-scripts';

/** One tool's text as the script sees it; a script that needs more reads less at a time. */
export const SCRIPT_ANSWER_MAX_CHARS = 200_000;
/** A tool's structured answer past this many characters of JSON is left out, and the text says so. */
export const SCRIPT_DATA_MAX_CHARS = 400_000;
/** What the model reads back of one script: its return value and what it printed. */
export const SCRIPT_REPORT_MAX_CHARS = 30_000;

/** A tool's result as any MCP client hands it back; only what a script reads of it. */
export interface ScriptToolResult {
  content: readonly { type?: string; text?: string }[];
  structuredContent?: unknown;
  isError?: boolean;
}

/** What a tool answered, as the script sees it. */
export type ScriptAnswer = ToolScriptAnswer;

export function refusedAnswer(why: string): ScriptAnswer {
  return { text: why, data: null, isError: true };
}

function textOf(result: ScriptToolResult): string {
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
export function scriptAnswerOf(result: ScriptToolResult): ScriptAnswer {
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
  /** The step of the program it was made in, when the program names its steps. */
  step?: string | null;
  /** It ran, and is a tool that creates, changes or sends something. */
  acted?: boolean;
}

/** A step of the program (`run.step`), as the record of the run keeps it. */
export interface ScriptStepRecord {
  key: string;
  name: string;
  /** `kept`: an earlier run finished it, and this one took its value without running it. */
  state: ToolScriptStep['state'];
  /** Tool calls made in it. */
  calls: number;
  /** Done, but its value could not be kept: it would run again. */
  unsaved?: boolean;
  /** A call in it changed something. */
  acted?: boolean;
  error?: string;
}

/** The steps the record keeps one by one: the first. Past these, only how many. */
export const SCRIPT_RECORD_MAX_STEPS = 300;

/** How much of one answer the kept record holds; the script saw all of it. */
const RECORD_ANSWER_MAX_CHARS = 4_000;
/** How much of one call's arguments the kept record holds. */
const RECORD_ARGS_MAX_CHARS = 2_000;
/** The calls the record keeps whole: the latest. A script may make ten thousand. */
export const SCRIPT_RECORD_MAX_CALLS = 200;
/** Failures told to the model one by one; past these, only how many more. */
export const SCRIPT_REPORT_MAX_FAILURES = 20;
const FAILURE_MAX_CHARS = 300;

/**
 * What a run's calls came to, kept as they are answered: the counts of
 * all of them, the first failures in the tools' own words, and the
 * latest calls themselves. Bounded however long the script runs, since a
 * script may run for hours and call thousands of times.
 */
export interface ScriptTally {
  total: number;
  ran: Map<string, number>;
  refused: Set<string>;
  failed: number;
  /** The first failures and refusals, as the script was told them. */
  failures: string[];
  /** The latest calls, oldest first, each cut to what the record holds. */
  recent: ScriptCallRecord[];
  /** The program's own steps, in the order it named them. */
  steps: ScriptStepRecord[];
  /** Steps named past the ones kept above. */
  stepsUnlisted: number;
  /** A call that changed something was made outside every step. */
  actedOutsideSteps: boolean;
}

export function emptyTally(): ScriptTally {
  return {
    total: 0,
    ran: new Map(),
    refused: new Set(),
    failed: 0,
    failures: [],
    recent: [],
    steps: [],
    stepsUnlisted: 0,
    actedOutsideSteps: false,
  };
}

/** A step started, ended, or was taken from an earlier run; the tally is changed in place. */
export function tallyStep(tally: ScriptTally, step: ToolScriptStep): ScriptTally {
  const known = tally.steps.find((entry) => entry.key === step.key);
  if (!known) {
    if (tally.steps.length >= SCRIPT_RECORD_MAX_STEPS) {
      if (step.state === 'working' || step.state === 'kept') tally.stepsUnlisted += 1;
      return tally;
    }
    tally.steps.push({ key: step.key, name: step.name, state: step.state, calls: 0 });
    return tally;
  }
  known.state = step.state;
  if (step.unsaved) known.unsaved = true;
  if (step.error) known.error = oneLine(step.error, FAILURE_MAX_CHARS);
  return tally;
}

/**
 * Whether starting the program again could repeat a change: a call that
 * changed something was made where no kept step covers it — outside
 * every step, or in a step that did not finish or whose value was not
 * kept. Such a run is picked up again only when somebody asks.
 */
export function scriptUnsafeToRepeat(tally: ScriptTally): boolean {
  return (
    tally.actedOutsideSteps ||
    tally.steps.some(
      (step) => step.acted === true && (step.state !== 'done' || step.unsaved === true)
    )
  );
}

/** The steps a later start of the same program would not run again. */
export function stepsKept(tally: ScriptTally): number {
  return tally.steps.filter(
    (step) => step.state === 'kept' || (step.state === 'done' && step.unsaved !== true)
  ).length;
}

function oneLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}

function recordArgs(args: Record<string, unknown>): Record<string, unknown> {
  const json = JSON.stringify(args);
  return json.length <= RECORD_ARGS_MAX_CHARS
    ? args
    : { cut: `${json.slice(0, RECORD_ARGS_MAX_CHARS)}…` };
}

/** One answered call counted; the tally is changed in place and handed back. */
export function tallyCall(tally: ScriptTally, call: ScriptCallRecord): ScriptTally {
  tally.total += 1;
  if (call.refused) tally.refused.add(call.tool);
  else {
    tally.ran.set(call.tool, (tally.ran.get(call.tool) ?? 0) + 1);
    if (call.answer.isError) tally.failed += 1;
  }
  const acted = call.acted === true && !call.refused;
  const step = call.step ? tally.steps.find((entry) => entry.key === call.step) : undefined;
  if (step) {
    step.calls += 1;
    if (acted) step.acted = true;
  } else if (acted) tally.actedOutsideSteps = true;
  if (call.answer.isError && tally.failures.length < SCRIPT_REPORT_MAX_FAILURES) {
    const line = `${call.tool}: ${oneLine(call.answer.text || 'failed', FAILURE_MAX_CHARS)}`;
    if (!tally.failures.includes(line)) tally.failures.push(line);
  }
  tally.recent.push({
    ...call,
    args: recordArgs(call.args),
    answer: {
      text: clip(call.answer.text || '(no output)', RECORD_ANSWER_MAX_CHARS),
      data: null,
      isError: call.answer.isError,
    },
  });
  if (tally.recent.length > SCRIPT_RECORD_MAX_CALLS) tally.recent.shift();
  return tally;
}

/** Why a script was asked to stop before it was done. */
export type ScriptStop = ToolScriptStop;

/** How a script ended, as the sandbox reports it. */
export interface ScriptOutcome {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  interrupted: boolean;
  truncated: boolean;
  timeoutMs: number;
  /** Asked to stop before it was done, and why; a stopped script may still have returned. */
  stopped?: ScriptStop | null;
  /** What the script returned; absent when it returned nothing. */
  returned?: unknown;
}

/** A script that did not run its course: it failed, or was stopped, whatever it then handed back. */
export function scriptFailed(outcome: ScriptOutcome): boolean {
  return (
    outcome.exitCode !== 0 ||
    outcome.timedOut ||
    outcome.interrupted ||
    (outcome.stopped ?? null) !== null
  );
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.4);
  const tail = max - head;
  return `${text.slice(0, head)}\n[... ${text.length - max} characters omitted ...]\n${text.slice(text.length - tail)}`;
}

function countsLine(tally: ScriptTally): string {
  const parts = [...tally.ran].map(([tool, count]) => (count === 1 ? tool : `${tool} ×${count}`));
  return [
    parts.length ? `Tool calls made: ${parts.join(', ')}.` : 'No tool calls were made.',
    ...(tally.failed ? [`${tally.failed} of them failed.`] : []),
    ...(tally.refused.size ? [`Not run from the script: ${[...tally.refused].join(', ')}.`] : []),
  ].join(' ');
}

/** A length of time as a person reads it: seconds, then minutes, then hours. */
export function scriptDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 120) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 120 ? `${minutes} min` : `${Math.round(minutes / 6) / 10} h`;
}

function statusLine(outcome: ScriptOutcome): string {
  const stopped = outcome.stopped ?? (outcome.timedOut ? 'time' : null);
  // Asked to stop and it wrapped up: what follows is what it had by then.
  const partial =
    outcome.exitCode === 0
      ? ' It returned what it had by then: the work is NOT complete.'
      : ' What it printed before that is below: the work is NOT complete.';
  if (stopped === 'time') {
    return `The script was stopped at its ${scriptDuration(outcome.timeoutMs)} limit.${partial}`;
  }
  if (stopped === 'calls') {
    return `The script was stopped at its limit of tool calls.${partial}`;
  }
  if (stopped === 'stopped' || outcome.interrupted) {
    return `The script was stopped before it finished.${partial}`;
  }
  return outcome.exitCode === 0 ? 'The script finished.' : 'The script failed.';
}

const STEP_SAYS: Record<ScriptStepRecord['state'], string> = {
  working: 'not finished',
  done: 'done',
  failed: 'failed',
  kept: 'kept from the earlier run, not run again',
};
/** Steps told to the model one by one; past these, only the ones that did not finish. */
const REPORT_MAX_STEPS = 40;

function stepLine(step: ScriptStepRecord): string {
  const says =
    step.state === 'done' && step.unsaved
      ? 'done, but its value was too large or not JSON to keep'
      : STEP_SAYS[step.state];
  return `- ${step.name}: ${says}${step.error ? ` (${step.error})` : ''}`;
}

function stepsSection(tally: ScriptTally): string | null {
  if (!tally.steps.length) return null;
  const listed =
    tally.steps.length <= REPORT_MAX_STEPS
      ? tally.steps
      : tally.steps.filter((step) => step.state === 'working' || step.state === 'failed');
  const finished = tally.steps.filter(
    (step) => step.state === 'done' || step.state === 'kept'
  ).length;
  const head = `Steps (${finished} of ${tally.steps.length + tally.stepsUnlisted} finished):`;
  return [head, ...listed.slice(0, REPORT_MAX_STEPS).map(stepLine)].join('\n');
}

/**
 * What the model reads back: how the script ended, what it returned and
 * printed, which tools it actually called and what the ones that failed
 * said — a script that acted has acted even when it then threw or was
 * stopped, and the model must know which calls went through, and what
 * went wrong, before it tries anything again.
 */
export function scriptReport(outcome: ScriptOutcome, tally: ScriptTally, note?: string): string {
  const sections = [`${statusLine(outcome)} ${countsLine(tally)}`];
  const steps = stepsSection(tally);
  if (steps) sections.push(steps);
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
  if (tally.failures.length) {
    const more = tally.failures.length >= SCRIPT_REPORT_MAX_FAILURES;
    sections.push(
      `Calls that failed or were not run:\n${tally.failures.map((line) => `- ${line}`).join('\n')}${
        more ? '\n(there may be more: only the first are listed)' : ''
      }`
    );
  }
  if (outcome.truncated) sections.push('Some of what it printed was cut.');
  // How to go on from here, as whoever ran it says it.
  if (note) sections.push(note);
  return clip(sections.join('\n\n'), SCRIPT_REPORT_MAX_CHARS);
}
