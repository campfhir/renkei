/**
 * A bot's `execute_tools`: one JavaScript program, written by the bot's
 * model, that calls the bot's READ tools as functions and hands back only
 * what it returns or prints. The same sandbox, harness and report as a
 * chat's (apps/web, lib/chat/execute-tools.ts; the shared halves are
 * @renkei/connector-sandbox's tool-scripts.ts and tool-script-report.ts).
 *
 * What differs is what a program may call. A bot changes nothing
 * directly — every change is staged for its owner (engine.ts) — and a
 * program is the bot, so it calls the tools the bot's own token reads
 * with and nothing else: a tool that changes something is refused with
 * the word to stage it. The program has no network; each call it asks
 * for is made here, by this process, on the run's own client.
 *
 * A program spends no model tokens, so it is one call of the run's tool
 * budget however many reads it makes; what bounds it is the run's active
 * time. It is stopped — told, with a few seconds to return what it has —
 * when the run is cancelled, runs out of time, or this worker shuts down.
 */

import type { LlmToolDef } from '@renkei/agent-llm';
import { EXECUTE_TOOLS_TOOL, STAGE_ACTIONS_TOOL } from '@renkei/agents/run-prompts';
import {
  TOOL_SCRIPT_DEFAULT_TIMEOUT_MS,
  TOOL_SCRIPT_MAX_CALLS,
  TOOL_SCRIPT_MAX_TIMEOUT_MS,
  emptyTally,
  refusedAnswer,
  scriptAnswerOf,
  scriptFailed,
  scriptReport,
  tallyCall,
  tallyStep,
  validateScriptCode,
  type ScriptAnswer,
  type ScriptStepRecord,
  type ScriptToolResult,
} from '@renkei/connector-sandbox';
import { clientFailure, type ScriptRunHandle, type sbRunToolScript } from '@renkei/sandbox-client';

/** Reads one program has in flight at once; the rest wait their turn. */
const SCRIPT_CONCURRENCY = 4;
/** The shortest run worth starting: less active time than this, and the bot is told to finish. */
const MIN_RUN_MS = 10_000;

export const BOT_EXECUTE_TOOLS_DEF: LlmToolDef = {
  name: EXECUTE_TOOLS_TOOL,
  description:
    'Run a JavaScript program that calls your read tools itself, and get back only what it ' +
    'returns or prints. Prefer it whenever part of the goal is many reads whose results you ' +
    'would only pass along, filter, join or count: one call here instead of one per item, done ' +
    'the same way every time, with none of the raw results in your context. It counts as ONE ' +
    'tool call of your budget, however many reads the program makes.\n\n' +
    'The code is the body of an async function. `tools.<name>(args)` calls one of your read ' +
    'tools by its exact name with the arguments its schema takes, and resolves to ' +
    '`{ text, data }`: `text` is what the tool says, `data` its structured answer when it has ' +
    'one (or its text parsed, when that is JSON), else null — check before relying on a field. ' +
    'A tool that fails rejects with an Error carrying the tool’s own message (`error.tool` names ' +
    'it): catch it where one failure should not end the run, and return the failures with the ' +
    'rest. Use `Promise.all` for reads that do not depend on each other (four run at once). ' +
    '`return` a value (JSON) and/or `console.log` what you need. There is no network and no ' +
    '`require`: the tools are the only way out.\n\n' +
    'Only tools that read can be called. Anything that creates, changes or sends is refused ' +
    `from a program: propose it with ${STAGE_ACTIONS_TOOL} afterwards, from what the program found. ` +
    `A program makes at most ${TOOL_SCRIPT_MAX_CALLS} calls and runs for ` +
    `${TOOL_SCRIPT_DEFAULT_TIMEOUT_MS / 1000}s unless timeoutSeconds says longer, never past the ` +
    'active time your run has left. At a limit, or when your owner stops the run, it is told, ' +
    'not killed: calls in flight and every later one reject with an error named ScriptStopped, ' +
    '`run.stopped` turns true, and it has ten seconds to return. So in anything long, keep ' +
    'results as you go, and on a stop return what you have with what is left to do. However ' +
    'it ends you are told which calls were made, which failed and why, and everything it ' +
    'printed or returned.\n\n' +
    'Checkpoints are yours to set, and worth setting in anything long: ' +
    '`const found = await run.step("Finding the open tickets", async () => { ... })` runs the ' +
    'function, keeps what it returns (JSON, up to about 100 KB: what you concluded, not ' +
    'everything you read), and shows your owner the step by its name as it starts and ends. ' +
    'If the worker restarts mid-program, the program is started again and every step that ' +
    'finished hands back its kept value without running. A step is known by its name, so give ' +
    'each its own (in a loop, put the item in the name). Without steps a program still runs; ' +
    'it simply starts over if it is started again.',
  inputSchema: {
    type: 'object',
    properties: {
      summary: {
        type: 'string',
        description: 'What this does, in a few plain words, for your owner’s timeline.',
      },
      code: {
        type: 'string',
        description:
          'The body of an async function, in JavaScript, with `tools` and `run` in scope.',
      },
      timeoutSeconds: {
        type: 'integer',
        minimum: 5,
        maximum: TOOL_SCRIPT_MAX_TIMEOUT_MS / 1000,
        description: `How long it may run (default ${TOOL_SCRIPT_DEFAULT_TIMEOUT_MS / 1000}).`,
      },
    },
    required: ['code'],
  },
};

export interface BotScriptInput {
  /** The call's arguments, as the model gave them. */
  args: Record<string, unknown>;
  /** The run's owner: whose sandbox the program runs in. */
  subject: string;
  /** Whether `name` is one of the bot's read tools. */
  reads(name: string): boolean;
  /** Whether `name` is a tool the bot stages rather than calls. */
  stages(name: string): boolean;
  /** One read, on the run's own client. */
  call(name: string, args: Record<string, unknown>): Promise<ScriptToolResult>;
  /** The active time the run has left, in milliseconds. */
  leftMs: number;
  /** Asks the program to stop and wrap up. */
  stop: AbortSignal;
  runScript: typeof sbRunToolScript;
  /**
   * Where the program's steps are kept, so the same call started again
   * goes on from them (@renkei/sandbox-client's tool-script-state.ts);
   * null when nothing can be kept.
   */
  state?: ScriptRunHandle | null;
  /** The program's steps changed: for whoever is watching the run. */
  onSteps?(steps: ScriptStepRecord[]): void;
}

export interface BotScriptOutcome {
  /** What the model reads back. */
  text: string;
  isError: boolean;
  /** Reads the program made. */
  calls: number;
  /** The steps it named, as each ended up. */
  steps: ScriptStepRecord[];
}

/** At most `limit` of `work` at once; the rest in the order they came. */
function limiter(limit: number): <T>(work: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (work) => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    running += 1;
    try {
      return await work();
    } finally {
      running -= 1;
      waiting.shift()?.();
    }
  };
}

/** How long this program may run: what it asked for, within the ceiling and the run's own time. */
export function botScriptTimeoutMs(asked: unknown, leftMs: number): number {
  const wanted =
    typeof asked === 'number' && Number.isFinite(asked) && asked > 0
      ? Math.floor(asked * 1000)
      : TOOL_SCRIPT_DEFAULT_TIMEOUT_MS;
  return Math.max(1_000, Math.min(wanted, TOOL_SCRIPT_MAX_TIMEOUT_MS, Math.floor(leftMs)));
}

export async function runBotScript(input: BotScriptInput): Promise<BotScriptOutcome> {
  const code = validateScriptCode(input.args.code);
  if (!code.ok) return { text: code.message, isError: true, calls: 0, steps: [] };
  if (input.leftMs < MIN_RUN_MS) {
    return {
      text: 'There is no active time left to run a program. Finish with what you have.',
      isError: true,
      calls: 0,
      steps: [],
    };
  }
  const timeoutMs = botScriptTimeoutMs(input.args.timeoutSeconds, input.leftMs);
  const tally = emptyTally();
  const oneAtATime = limiter(SCRIPT_CONCURRENCY);
  const state = input.state ?? null;
  // Steps are kept one after another, in the order they ended.
  let keeping: Promise<void> = Promise.resolve();
  const ran = await input.runScript(
    { subject: input.subject },
    { code: code.code, timeoutMs, ...(state ? { saved: state.saved } : {}) },
    {
      stop: input.stop,
      onStep: (step) => {
        tallyStep(tally, step);
        input.onSteps?.(tally.steps);
        if (step.state !== 'done') return;
        keeping = keeping.then(async () => {
          const kept = state ? await state.keep(step) : false;
          if (!kept) tallyStep(tally, { ...step, unsaved: true });
        });
      },
      onCall: async (asked) => {
        const startedAt = Date.now();
        const refusal = input.reads(asked.tool)
          ? null
          : input.stages(asked.tool)
            ? `${asked.tool} changes something, so a program cannot call it: propose it with ${STAGE_ACTIONS_TOOL} afterwards.`
            : `There is no read tool ${asked.tool}. A program calls your read tools, by their exact names.`;
        const answer: ScriptAnswer =
          refusal !== null
            ? refusedAnswer(refusal)
            : await oneAtATime(async () => {
                if (input.stop.aborted) return refusedAnswer('The script was stopped.');
                try {
                  return scriptAnswerOf(await input.call(asked.tool, asked.args));
                } catch (error) {
                  return refusedAnswer(
                    `${asked.tool} failed: ${error instanceof Error ? error.message : String(error)}`
                  );
                }
              });
        tallyCall(tally, {
          id: asked.id,
          tool: asked.tool,
          args: asked.args,
          answer,
          refused: refusal !== null,
          durationMs: Date.now() - startedAt,
          step: asked.step ?? null,
        });
        if (asked.step) input.onSteps?.(tally.steps);
        return answer;
      },
    }
  );
  await keeping.catch(() => undefined);
  const calls = [...tally.ran.values()].reduce((sum, count) => sum + count, 0);
  const steps = tally.steps;
  if (!ran.ok) {
    const message =
      ran.err.kind === 'op' && ran.err.message ? ran.err.message : clientFailure(ran.err).message;
    const unfinished = {
      exitCode: null,
      stdout: '',
      stderr: '',
      timedOut: false,
      interrupted: true,
      truncated: false,
      timeoutMs,
    };
    return {
      text: tally.total
        ? `The script did not run to its end: ${message}\n\n${scriptReport(unfinished, tally)}`
        : `The script could not be run: ${message}`,
      isError: true,
      calls,
      steps,
    };
  }
  return { text: scriptReport(ran.val, tally), isError: scriptFailed(ran.val), calls, steps };
}
