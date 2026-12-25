/**
 * Tool scripts — the pure half of `execute_tools`: a chat's model writes
 * one JavaScript program that calls the chat's tools as functions, and
 * only what the program prints or returns goes back to the model. Twelve
 * tickets read and totalled is then one call of the model's instead of
 * thirteen, and the twelve results never enter its context.
 *
 * The program runs where every script runs (apps/worker-sandbox,
 * src/tool-scripts.ts): a throwaway directory, the caller's own uid, no
 * network. So it cannot call a tool itself. It asks: a line on a pipe to
 * the worker, which relays it to the web app that started the run; the
 * app makes the call under the chat's own rules and sends the answer back
 * down. No token, key or address is ever inside the sandbox.
 *
 * Here: the bounds, the lines both pipes carry, and the harness — the
 * Node program the worker starts, which gives the model's code its
 * `tools` object and speaks the pipe for it.
 */

import { isRecord } from '@renkei/guards';

// ─── Bounds ─────────────────────────────────────────────────────────────────

export const TOOL_SCRIPT_DEFAULT_TIMEOUT_MS = 2 * 60_000;
/**
 * A working day. A program spends no model tokens while it runs, so what
 * bounds it is how long the things it calls take, not what it costs to
 * think: a sweep over every ticket of a year is a program's work.
 */
export const TOOL_SCRIPT_MAX_TIMEOUT_MS = 8 * 60 * 60_000;
/** Tool calls one program may make; a loop that never ends stops here. */
export const TOOL_SCRIPT_MAX_CALLS = 10_000;
/**
 * How long a program asked to stop — by the person, at its time limit, at
 * its last call — has to return what it has before it is killed.
 */
export const TOOL_SCRIPT_STOP_GRACE_MS = 10_000;
/** How often a run's stream says it is still there, so nothing in between hangs up on a quiet one. */
export const TOOL_SCRIPT_BEAT_MS = 20_000;
/** Programs one worker runs at once: each is a Node process that mostly waits on its calls. */
export const TOOL_SCRIPT_MAX_CONCURRENT_RUNS = 16;
/** Programs one caller has running at once on a worker. */
export const TOOL_SCRIPT_MAX_RUNS_PER_CALLER = 4;
/** One call's arguments or answer on the pipe, in bytes of JSON. */
export const TOOL_SCRIPT_MAX_MESSAGE_BYTES = 900_000;
/** V8's heap for one program, in megabytes: it shapes text, it does not hold a dataset. */
export const TOOL_SCRIPT_HEAP_MB = 512;

/** One checkpoint's value, in bytes of JSON: a step keeps what it concluded, not what it read. */
export const TOOL_SCRIPT_MAX_CHECKPOINT_BYTES = 128_000;
/** Everything one run keeps at its checkpoints, in bytes of JSON; past it a step still runs, unkept. */
export const TOOL_SCRIPT_MAX_SAVED_BYTES = 4_000_000;
/** Steps one run may name. */
export const TOOL_SCRIPT_MAX_STEPS = 2_000;
/** A step's name, as the person reads it. */
export const TOOL_SCRIPT_STEP_NAME_MAX_CHARS = 120;

export const TOOL_SCRIPT_MAIN_FILE = 'main.mjs';
/** The values of the steps an earlier run of the same program finished, by step key. */
export const TOOL_SCRIPT_SAVED_FILE = 'saved.json';
export const TOOL_SCRIPT_CODE_FILE = 'script.js';

/** Bound a caller's timeout request to what one program may take. */
export function toolScriptTimeoutMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return TOOL_SCRIPT_DEFAULT_TIMEOUT_MS;
  }
  return Math.min(TOOL_SCRIPT_MAX_TIMEOUT_MS, Math.max(1_000, Math.floor(value)));
}

// ─── The lines on the pipes ─────────────────────────────────────────────────

/** Tool names as the model calls them. */
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,200}$/;

/** What a tool answered, as the program sees it. */
export interface ToolScriptAnswer {
  /** The tool's text. */
  text: string;
  /** Its structured answer, or its text read as JSON when it is that; else null. */
  data: unknown;
  isError: boolean;
}

/** What the program says to the worker, one JSON object per line. */
export type ToolScriptRequest =
  | { kind: 'call'; id: number; tool: string; args: Record<string, unknown>; step: string | null }
  | { kind: 'step'; step: ToolScriptStep }
  | { kind: 'return'; value: unknown };

/**
 * A step of the program (`run.step(name, fn)`), as it changes: `working`
 * when it starts, `done` with what it returned, `failed` with why, and
 * `kept` when an earlier run finished it and this one took its value
 * without running it. A `done` step whose value could not be kept (not
 * JSON, or too large) says `unsaved`: it ran, and would run again.
 */
export interface ToolScriptStep {
  /** The step's name, with its count when the program used the name before. */
  key: string;
  name: string;
  state: 'working' | 'done' | 'failed' | 'kept';
  value?: unknown;
  unsaved?: boolean;
  error?: string;
}

const STEP_STATES = new Set(['working', 'done', 'failed', 'kept']);

function stepOf(value: unknown): ToolScriptStep | null {
  if (!isRecord(value)) return null;
  const { key, name, state } = value;
  if (typeof key !== 'string' || !key || key.length > TOOL_SCRIPT_STEP_NAME_MAX_CHARS + 12) {
    return null;
  }
  if (typeof state !== 'string' || !STEP_STATES.has(state)) return null;
  return {
    key,
    name: typeof name === 'string' && name ? name : key,
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- checked against STEP_STATES above
    state: state as ToolScriptStep['state'],
    ...('value' in value ? { value: value.value } : {}),
    ...(value.unsaved === true ? { unsaved: true } : {}),
    ...(typeof value.error === 'string' ? { error: value.error.slice(0, 500) } : {}),
  };
}

/** One line from the program, read; null when it is not one of ours. */
export function parseToolScriptRequest(line: string): ToolScriptRequest | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if ('return' in parsed) return { kind: 'return', value: parsed.return };
  if ('step' in parsed && !('tool' in parsed)) {
    const step = stepOf(parsed.step);
    return step ? { kind: 'step', step } : null;
  }
  const { id, tool, args } = parsed;
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 0) return null;
  if (typeof tool !== 'string' || !TOOL_NAME.test(tool)) return null;
  return {
    kind: 'call',
    id,
    tool,
    args: isRecord(args) ? args : {},
    step: typeof parsed.step === 'string' ? parsed.step : null,
  };
}

/** An answer as it came over the wire, read; anything unreadable is a failed call. */
export function toolScriptAnswerOf(value: unknown): ToolScriptAnswer {
  if (!isRecord(value))
    return { text: 'The tool answered nothing readable.', data: null, isError: true };
  return {
    text: typeof value.text === 'string' ? value.text : '',
    data: value.data ?? null,
    isError: value.isError === true,
  };
}

/** Why a program was asked to stop before it was done. */
export type ToolScriptStop = 'stopped' | 'time' | 'calls';

/** What a program is told of each, as the reason on `run.reason` and on the calls it rejects. */
export const TOOL_SCRIPT_STOP_REASONS: Record<ToolScriptStop, string> = {
  stopped: 'The script was stopped',
  time: 'The script reached its time limit',
  calls: `The script reached its limit of ${TOOL_SCRIPT_MAX_CALLS} tool calls`,
};

/** The line that asks the harness to stop: its calls reject and the program wraps up. */
export function toolScriptStopLine(why: ToolScriptStop): string {
  return `${JSON.stringify({ stop: TOOL_SCRIPT_STOP_REASONS[why] })}\n`;
}

/** The line that answers call `id`, as the harness reads it on its stdin. */
export function toolScriptAnswerLine(id: number, answer: ToolScriptAnswer): string {
  return `${JSON.stringify({ id, result: answer })}\n`;
}

// ─── The harness ────────────────────────────────────────────────────────────

/**
 * The program the worker starts. It reads the model's code from
 * TOOL_SCRIPT_CODE_FILE and runs it as the body of an async function with
 * `tools` in scope: `await tools.jira_search({ jql })` resolves to
 * `{ text, data }` and rejects when the tool failed, so a program reads
 * like any other and a `try` decides what a failure means. Calls go out
 * on descriptor 3 and answers come in on stdin, so nothing the program
 * prints can be mistaken for either; what it returns goes out the same
 * way. `fetch`, `process` and `require` are the runtime's own and reach
 * nothing: the run has no network and an empty environment.
 *
 * A program is not cut off mid-sentence. Asked to stop (a `stop` line),
 * the harness sets `run.stopped`, rejects the calls in flight and every
 * later one with an error named ScriptStopped, and leaves the program
 * TOOL_SCRIPT_STOP_GRACE_MS to return what it has; a program that threw
 * only because it was stopped ends having printed what it printed.
 *
 * A program may name its own checkpoints: `await run.step(name, fn)` runs
 * `fn`, says so on the pipe as it starts and ends, and hands its value to
 * the caller to keep. Started again with those values beside it
 * (TOOL_SCRIPT_SAVED_FILE), the same program takes a finished step's
 * value without running it, so a run cut off by a restart goes on from
 * its last finished step. Nothing obliges a program to use it. A call
 * carries the step it was made in, so the caller knows what a step that
 * was cut off had already done.
 */
export const TOOL_SCRIPT_HARNESS = String.raw`
import { AsyncLocalStorage } from 'node:async_hooks';
import { createWriteStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const out = createWriteStream(null, { fd: 3 });
const waiting = new Map();
let next = 0;
const run = { stopped: false, reason: null };

function stoppedError() {
  const error = new Error(run.reason + '; no more tool calls are made.');
  error.name = 'ScriptStopped';
  return error;
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (typeof message.stop === 'string' && !run.stopped) {
    run.stopped = true;
    run.reason = message.stop;
    for (const call of waiting.values()) call.reject(stoppedError());
    waiting.clear();
    return;
  }
  const call = waiting.get(message.id);
  if (!call) return;
  waiting.delete(message.id);
  const result = message.result ?? {};
  if (result.isError) {
    const error = new Error(result.text || call.tool + ' failed');
    error.tool = call.tool;
    call.reject(error);
  } else {
    call.resolve({ text: result.text ?? '', data: result.data ?? null });
  }
});

function call(tool, args) {
  if (run.stopped) return Promise.reject(stoppedError());
  return new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { tool, resolve, reject });
    const step = inStep.getStore();
    out.write(JSON.stringify({ id, tool, args: args ?? {}, ...(step ? { step } : {}) }) + '\n');
  });
}

const inStep = new AsyncLocalStorage();
let saved = {};
try {
  saved = JSON.parse(readFileSync('${TOOL_SCRIPT_SAVED_FILE}', 'utf8')) ?? {};
} catch {
  // A first run has none.
}
const named = new Map();

function sayStep(step) {
  out.write(JSON.stringify({ step }) + '\n');
}

run.step = async (label, work) => {
  if (typeof work !== 'function') throw new TypeError('run.step(name, fn) takes a function');
  const name = String(label ?? '').trim().slice(0, ${TOOL_SCRIPT_STEP_NAME_MAX_CHARS}) || 'Step';
  // The second step of a name is its own step: counted in the order the program names them.
  const count = (named.get(name) ?? 0) + 1;
  named.set(name, count);
  const key = count === 1 ? name : name + ' #' + count;
  if (Object.hasOwn(saved, key)) {
    sayStep({ key, name, state: 'kept' });
    return saved[key];
  }
  if (run.stopped) throw stoppedError();
  sayStep({ key, name, state: 'working' });
  let value;
  try {
    value = await inStep.run(key, work);
  } catch (error) {
    sayStep({ key, name, state: 'failed', error: String((error && error.message) || error).slice(0, 500) });
    throw error;
  }
  let kept;
  try {
    kept = JSON.stringify(value ?? null);
  } catch {
    kept = undefined;
  }
  if (kept !== undefined && Buffer.byteLength(kept) <= ${TOOL_SCRIPT_MAX_CHECKPOINT_BYTES}) {
    sayStep({ key, name, state: 'done', value: value ?? null });
  } else {
    sayStep({ key, name, state: 'done', unsaved: true });
  }
  return value;
};

const tools = new Proxy(
  {},
  { get: (_, name) => (typeof name === 'string' ? (args) => call(name, args) : undefined) }
);

const AsyncFunction = (async () => {}).constructor;
try {
  const main = new AsyncFunction('tools', 'run', readFileSync('${TOOL_SCRIPT_CODE_FILE}', 'utf8'));
  const value = await main(tools, run);
  if (value !== undefined) {
    let line;
    try {
      line = JSON.stringify({ return: value });
    } catch {
      line = JSON.stringify({ return: String(value) });
    }
    await new Promise((done) => out.write(line + '\n', done));
  }
  process.exit(0);
} catch (error) {
  // Stopped, and the program did not catch it: said in one line, not as a fault of its own.
  if (error && error.name === 'ScriptStopped') console.error(error.message);
  else console.error(error && error.stack ? error.stack : String(error));
  process.exit(1);
}
`;
