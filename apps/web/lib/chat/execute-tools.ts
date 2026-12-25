/**
 * `execute_tools`: the chat's model writes one JavaScript program that
 * calls the chat's tools as functions, and only what the program returns
 * or prints comes back. Reading twelve tickets and totalling them is then
 * one call of the model's rather than thirteen, the twelve results never
 * enter its context, and what is done with them — the join, the filter,
 * the count — is done by a program, the same way every time, rather than
 * by a model retyping what it read.
 *
 * The program runs in the sandbox with no network (apps/worker-sandbox,
 * tool-scripts.ts) and so cannot call anything itself: each call it asks
 * for comes here, and THIS process makes it — the turn's own local tools
 * and its own connector client, under the turn's own layers. What a
 * script may call and what it is told when it may not is
 * execute-tools.model.ts: as a code space's Auto mode decides, with a
 * refusal where Auto mode would stop and ask.
 *
 * The run is kept the way a helper bot's is (subagent-runs.ts): the
 * calls the script made and what each got, keyed to this call, for the
 * card in the thread. Nothing of that record is read back into a model.
 *
 * A program spends no model tokens while it runs, so it may run for
 * hours and call thousands of times. One the reply waits on has what the
 * turn can spare; a longer one works a task of the chat's list in the
 * background, as a background helper bot does (subagent-tasks.ts), and
 * its result completes the task. Either is stopped like a helper bot —
 * the person's Stop on its card, its task cancelled, the turn's own Stop
 * — and a stop is not a kill: the program is told, hands back what it
 * has, and the model reads that with what was and was not done.
 *
 * A program may name its own checkpoints, `run.step(name, fn)`, and is
 * not obliged to. Each finished step's value is kept as it ends
 * (@renkei/sandbox-client's tool-script-state.ts, sealed under the
 * chat's key), and the steps are what the card shows. A script whose
 * process went away is started again with those values and runs only
 * what is left: a background one by the sweep (script-recovery.ts), one
 * the reply waited on by the model, which is told the id to pass as
 * `resume` — as it can for a script that failed or was stopped, with the
 * program changed where it went wrong. A script that changed something
 * no kept step covers is never started again unasked.
 */

import type { LlmToolDef } from '@renkei/agent-llm';
import type { McpClient, McpToolResult } from '@renkei/mcp-client';
import {
  TOOL_SCRIPT_DEFAULT_TIMEOUT_MS,
  TOOL_SCRIPT_MAX_CALLS,
  TOOL_SCRIPT_MAX_SAVED_BYTES,
  TOOL_SCRIPT_MAX_TIMEOUT_MS,
  validateScriptCode,
} from '@renkei/connector-sandbox';
import { getDataStore } from '@renkei/db';
import {
  clientFailure,
  openScriptRun,
  readScriptSpec,
  sbRunToolScript,
  type SandboxTarget,
  type ScriptRunHandle,
  type ScriptSeal,
  type WireToolScriptCall,
  type WireToolScriptStep,
} from '@renkei/sandbox-client';
import { isUuid } from '@/lib/uuid';
import type { ContentCipher } from './content-crypto';
import { errorResult, type LocalTool, type LocalToolContext } from './local-tools';
import {
  SCRIPT_CONCURRENCY,
  SCRIPT_SUMMARY_MAX_CHARS,
  decideScriptCall,
  emptyTally,
  refusedAnswer,
  scriptAnswerOf,
  scriptFailed,
  scriptReport,
  scriptSummaryOf,
  scriptTimeLimit,
  scriptTranscript,
  scriptUnsafeToRepeat,
  stepsKept,
  tallyCall,
  tallyStep,
  type ScriptAnswer,
  type ScriptSurface,
} from './execute-tools.model';
import { watchSubagentStop } from './subagent-stops';
import { namesTask, settleLinkedTask, startInBackground, startLinkedTask } from './subagent-tasks';
import { findTask, isFinished } from './tasks/graph';
import { listTasks } from './tasks/store';
import { EXECUTE_TOOLS_TOOL } from './subagent-tools';
import type { ChatTaskView } from './tasks/graph';

export { EXECUTE_TOOLS_TOOL } from './subagent-tools';

/** What one of the script's connector calls may take; a local tool's own limit wins. */
const CALL_TIMEOUT_MS = 120_000;
/** Files one script's calls may hand the chat. */
const SCRIPT_MAX_DOCUMENTS = 50;
/** How often the kept record is brought up to date while a script runs. */
const PROGRESS_EVERY_MS = 2_000;
/** How often a quiet script's record is touched, so the sweep knows it is alive (subagent-recovery.ts). */
const HEARTBEAT_EVERY_MS = 20_000;
/** How often a script looks at whether it was stopped from another process. */
const STOP_POLL_MS = 10_000;
/** What a script the reply waits on may take where the turn says nothing. */
const IN_TURN_DEFAULT_MAX_MS = 5 * 60_000;
/** Past the script's own longest run, so the turn's per-tool race never fires on one still going. */
export const EXECUTE_TOOLS_TIMEOUT_MS = TOOL_SCRIPT_MAX_TIMEOUT_MS + 90_000;

export interface ExecuteToolsOptions {
  /** What a script may call (execute-tools.model.ts), built from the turn's tools and layers. */
  surface: ScriptSurface;
  /** The turn's connector client; null in a chat with no connector tools. */
  mcp: McpClient | null;
  /**
   * The turn's own local tools, by name: run through the turn's set, so
   * a script's call is counted like any other. Null for a name that is
   * not one of them.
   */
  local(name: string): {
    timeoutMs: number | null;
    run(args: Record<string, unknown>, context: LocalToolContext): Promise<McpToolResult>;
  } | null;
  /**
   * The longest a script the reply waits on may run: what the turn's own
   * clock can spare. Longer ones go to the background, on a task.
   */
  inTurnMaxMs?: number;
  /** Whether the chat keeps a task list, so a script can work one in the background. */
  tasks?: boolean;
  /** Runs the program; the sandbox's, or a fake in tests. */
  runScript?: typeof sbRunToolScript;
  now?: () => number;
}

const hours = TOOL_SCRIPT_MAX_TIMEOUT_MS / 3_600_000;

function description(inTurnMaxMs: number, tasks: boolean): string {
  return (
    'Run a JavaScript program that calls this chat’s tools itself, and get back only what it ' +
    'returns or prints. Prefer it whenever a task takes several tool calls whose results you would ' +
    'only pass along, filter, join or count — reading every ticket a search found, checking a ' +
    'list of pages, totalling across systems, working through hundreds of records: one call here ' +
    'instead of one per item, done the same way every time, with none of the raw results in this ' +
    'conversation. A program costs nothing to think with while it runs, so it can do far more ' +
    'than you could call by call. For a single call, or when you must read a result and think ' +
    'before the next, call the tool directly.\n\n' +
    'The code is the body of an async function. `tools.<name>(args)` calls any tool of this ' +
    'chat by its exact name with the arguments its schema takes, and resolves to ' +
    '`{ text, data }`: `text` is what the tool says, `data` its structured answer when it has ' +
    'one (or its text parsed, when that is JSON), else null — check before relying on a field. ' +
    'A tool that fails rejects with an Error carrying the tool’s own message (`error.tool` names ' +
    'it): catch it where one failure should not end the run, and collect the failures to return ' +
    'with the rest. Use `Promise.all` for calls that do not depend on each other (four run at ' +
    'once). `return` a value (JSON) and/or `console.log` what you need; keep it to what you will ' +
    'actually use. There is no network, no filesystem worth using and no `require` of packages: ' +
    'the tools are the only way out.\n\n' +
    'Tools that only read run freely. A tool that creates, changes or sends something runs ' +
    'only if the person lets it run without asking; otherwise the call rejects and says so — ' +
    'make that call yourself afterwards, outside the script. Tools that show the person a card ' +
    'or a form, or hand work to a bot, cannot be called from a script.\n\n' +
    `A script makes at most ${TOOL_SCRIPT_MAX_CALLS} calls. One this reply waits on runs for ` +
    `${TOOL_SCRIPT_DEFAULT_TIMEOUT_MS / 1000}s unless timeoutSeconds says longer, up to ${Math.round(inTurnMaxMs / 60_000)} minutes. ` +
    (tasks
      ? `For longer work — up to ${hours} hours — create a task (chat_task_create) and pass its number as task_id with background: true: ` +
        'the call answers at once, the script works on while you carry on or wait (chat_task_wait), and its result completes the task. '
      : '') +
    'The person can stop a script at any time, and it stops at its limits. It is then told, not ' +
    'killed: calls in flight and every later call reject with an error named ScriptStopped, ' +
    '`run.stopped` turns true, and the program has ten seconds to return. So in anything long, ' +
    'keep results as you go, `console.log` progress, and on a stop return what you have with ' +
    'what is left to do. Whatever ends it — finished, failed, stopped — you are told which ' +
    'calls were made, which failed and why, and everything it printed or returned: read that ' +
    'before running anything again, because the calls it made were made.\n\n' +
    'Checkpoints are yours to set, and worth setting in anything long: ' +
    '`const found = await run.step("Finding the open tickets", async () => { ... })` runs the ' +
    'function, keeps what it returns (JSON, up to about 100 KB: keep what you concluded, not ' +
    'everything you read), and shows the person the step by its name as it starts and ends. If ' +
    'the script is cut off — the service restarts, it is stopped, it fails further on — it can be ' +
    'started again and every step that finished hands back its kept value without running: you ' +
    'are told the id to pass as `resume`, with the same code or with it corrected. A step is ' +
    'known by its name, so give each its own (in a loop, put the item in the name), and split ' +
    'long work into steps of a size you would not mind repeating. Whatever is outside a step ' +
    'runs again from the top, so put every call that changes something inside one. Without ' +
    'steps a script still runs; it simply starts over if it is started again.'
  );
}

function definition(inTurnMaxMs: number, tasks: boolean): LlmToolDef {
  return {
    name: EXECUTE_TOOLS_TOOL,
    description: description(inTurnMaxMs, tasks),
    inputSchema: {
      type: 'object',
      properties: {
        summary: {
          type: 'string',
          minLength: 1,
          maxLength: SCRIPT_SUMMARY_MAX_CHARS,
          description:
            'What this does, for the person, in a few plain words: "Reading the 12 open tickets and totalling hours".',
        },
        code: {
          type: 'string',
          minLength: 1,
          description:
            'The body of an async function, in JavaScript, with `tools` and `run` in scope. With `resume`, leave it out to run the same program again.',
        },
        resume: {
          type: 'string',
          description:
            'The id of an earlier script of this chat, as its result gave it: this one starts with the values that one’s finished steps kept, and runs only the steps that had not finished.',
        },
        timeoutSeconds: {
          type: 'integer',
          minimum: 5,
          maximum: TOOL_SCRIPT_MAX_TIMEOUT_MS / 1000,
          description: `How long it may run (default ${TOOL_SCRIPT_DEFAULT_TIMEOUT_MS / 1000}).`,
        },
        ...(tasks
          ? {
              task_id: {
                type: ['integer', 'string'],
                description:
                  'A task of this chat’s list (its number) the script works: it goes in progress now and the script’s result completes it.',
              },
              background: {
                type: 'boolean',
                description:
                  'Needs task_id. Return at once and let the script work while you carry on; its task completes with its result. Wait for it with chat_task_wait.',
              },
            }
          : {}),
      },
      required: ['summary'],
    },
  };
}

/** The tool as a chat with a task list and five minutes to spare is offered it. */
export const EXECUTE_TOOLS_DEF: LlmToolDef = definition(IN_TURN_DEFAULT_MAX_MS, true);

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

function withTimeout<T>(promise: Promise<T>, ms: number, tool: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${tool} did not answer within ${Math.round(ms / 1000)}s`)),
      ms
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    );
  });
}

function sandboxTargetOf(context: LocalToolContext): SandboxTarget {
  return context.sandboxScope
    ? { subject: context.subject, scope: context.sandboxScope }
    : { subject: context.subject };
}

/** One script, asked for and checked. */
interface ScriptRun {
  toolUseId: string;
  code: string;
  summary: string;
  timeoutMs: number;
  linked: ChatTaskView | null;
  background: boolean;
  /** The task as the model named it, kept so the run can find it again. */
  taskRef: unknown;
  /** An earlier script whose kept steps this one starts with. */
  continueFrom: string | null;
}

/** A chat's script state is sealed as its messages are. */
function chatSeal(cipher: ContentCipher): ScriptSeal {
  return {
    seal: async (text) => {
      const sealed = cipher.seal(text);
      return sealed.ok ? sealed.val : null;
    },
    open: async (stored) => cipher.open(stored),
  };
}

function resumeNote(id: string, kept: number): string {
  return (
    `${kept} finished step${kept === 1 ? ' is' : 's are'} kept. To go on from ${kept === 1 ? 'it' : 'them'} rather than start over, call execute_tools with resume: "${id}" — ` +
    'with no code to run the same program, or with the code corrected: a step is known by its name, and one that finished is not run again.'
  );
}

export function executeToolsTool(options: ExecuteToolsOptions): LocalTool {
  const runScript = options.runScript ?? sbRunToolScript;
  const now = options.now ?? Date.now;
  const inTurnMaxMs = options.inTurnMaxMs ?? IN_TURN_DEFAULT_MAX_MS;
  const tasks = options.tasks !== false;

  /** Runs one script to its end, under `context` (the turn's, or the background's). */
  const work = async (script: ScriptRun, context: LocalToolContext): Promise<McpToolResult> => {
    const { toolUseId, timeoutMs } = script;
    const tally = emptyTally();
    // Files the script's calls handed back (a document written, a chart
    // drawn): kept for the chat as any call's are, and not read back to
    // the model, which asked for a program so that it would not be.
    const documents: unknown[] = [];
    const keep = (result: McpToolResult): McpToolResult => {
      const handed = result.meta.renkeiDocuments;
      if (Array.isArray(handed)) {
        documents.push(...handed.slice(0, SCRIPT_MAX_DOCUMENTS - documents.length));
      }
      return result;
    };
    const meta = (): Record<string, unknown> =>
      documents.length ? { renkeiDocuments: documents, renkeiDocumentsShown: false } : {};

    const recorder = toolUseId ? context.subagents : undefined;
    const runId =
      (await recorder?.start({
        toolUseId,
        task: script.summary || 'A tool script',
        instructions: null,
        readOnly: false,
        maxSteps: 1,
        model: null,
        taskId: script.linked?.id ?? null,
        background: script.background,
      })) ?? null;

    // Stopped three ways, all of them a word to the program rather than
    // a kill: the person's Stop on this run (here, or on another replica,
    // seen on its row), and whatever ends its context — the turn's Stop,
    // or for a background script its task cancelled or the process going.
    // What the run keeps so that it can be picked up again; null when
    // nothing can be kept, and the script then simply runs.
    const handle: ScriptRunHandle | null = toolUseId
      ? await openScriptRun({
          owner: { chatId: context.chatId },
          callId: toolUseId,
          spec: {
            code: script.code,
            summary: script.summary,
            taskRef: script.taskRef ?? null,
            background: script.background,
          },
          deadlineAt: new Date(now() + timeoutMs),
          seal: chatSeal(context.cipher),
          maxSavedBytes: TOOL_SCRIPT_MAX_SAVED_BYTES,
          continueFrom: script.continueFrom,
        })
      : null;
    const progressOf = () => ({ steps: tally.steps, stepsUnlisted: tally.stepsUnlisted });
    // Steps are kept one after another, in the order they ended.
    let keeping: Promise<void> = Promise.resolve();
    const onStep = (step: WireToolScriptStep): void => {
      tallyStep(tally, step);
      dirty = true;
      if (step.state !== 'done') return;
      keeping = keeping.then(async () => {
        const kept = handle ? await handle.keep(step) : false;
        if (!kept) tallyStep(tally, { ...step, unsaved: true });
        await handle?.markUnsafe(scriptUnsafeToRepeat(tally));
      });
    };

    const stop = new AbortController();
    const unwatch = toolUseId
      ? watchSubagentStop(context.chatId, toolUseId, stop)
      : () => undefined;
    const onContextEnd = (): void => stop.abort();
    if (context.signal?.aborted) stop.abort();
    else context.signal?.addEventListener('abort', onContextEnd, { once: true });

    // The record follows the run for whoever has the card open, on a
    // clock rather than on every call of a script that makes thousands;
    // a quiet stretch still touches it, so it is known to be alive.
    let lastTool: string | null = null;
    let dirty = false;
    let toldAt = now();
    const tick = setInterval(() => {
      if (!runId) return;
      if (!dirty && now() - toldAt < HEARTBEAT_EVERY_MS) return;
      const withTranscript = dirty;
      dirty = false;
      toldAt = now();
      if (withTranscript && tally.steps.length) void handle?.tell(progressOf());
      void recorder
        ?.progress(runId, {
          steps: 1,
          toolCalls: tally.total,
          lastTool,
          usage: { inputTokens: 0, outputTokens: 0 },
          ...(withTranscript ? { transcript: scriptTranscript(toolUseId, tally) } : {}),
        })
        .catch(() => undefined);
    }, PROGRESS_EVERY_MS);
    tick.unref?.();
    const poll = setInterval(() => {
      if (!runId || stop.signal.aborted) return;
      void recorder
        ?.stopped?.(runId)
        .then((reason) => {
          if (reason !== null) stop.abort();
        })
        .catch(() => undefined);
    }, STOP_POLL_MS);
    poll.unref?.();

    const inTurn = limiter(SCRIPT_CONCURRENCY);
    const call = async (asked: WireToolScriptCall): Promise<ScriptAnswer> => {
      const decision = decideScriptCall(options.surface, asked.tool);
      const startedAt = now();
      let answer: ScriptAnswer;
      if (!decision.run) {
        answer = refusedAnswer(decision.why);
      } else {
        answer = await inTurn(async () => {
          // Asked for before the stop and still waiting its turn: not made.
          if (stop.signal.aborted) return refusedAnswer('The script was stopped.');
          // Said before the change is made: a process that goes away right
          // after must not find the run looking safe to start again.
          if (decision.kind !== 'read') await handle?.markUnsafe(true);
          try {
            const local = options.local(asked.tool);
            if (local) {
              return scriptAnswerOf(
                keep(
                  await withTimeout(
                    local.run(asked.args, {
                      ...context,
                      // Its own record is this run's; a tool inside it keeps none.
                      subagents: undefined,
                      toolUseId: `${toolUseId}:${asked.id}`,
                    }),
                    local.timeoutMs ?? CALL_TIMEOUT_MS,
                    asked.tool
                  )
                )
              );
            }
            if (!options.mcp) return refusedAnswer(`${asked.tool} is not available in this chat.`);
            return scriptAnswerOf(
              keep(await options.mcp.callTool(asked.tool, asked.args, CALL_TIMEOUT_MS, stop.signal))
            );
          } catch (error) {
            return refusedAnswer(
              `${asked.tool} failed: ${error instanceof Error ? error.message : String(error)}`
            );
          }
        });
      }
      tallyCall(tally, {
        id: asked.id,
        tool: asked.tool,
        args: asked.args,
        answer,
        refused: !decision.run,
        durationMs: now() - startedAt,
        step: asked.step ?? null,
        acted: decision.run && decision.kind !== 'read',
      });
      lastTool = asked.tool;
      dirty = true;
      return answer;
    };

    const finish = async (
      status: 'completed' | 'failed' | 'interrupted',
      report: string,
      error: string | null
    ): Promise<void> => {
      clearInterval(tick);
      clearInterval(poll);
      unwatch();
      context.signal?.removeEventListener('abort', onContextEnd);
      await keeping.catch(() => undefined);
      if (tally.steps.length) await handle?.tell(progressOf());
      await handle?.finish(status);
      if (!runId) return;
      await recorder?.finish(runId, {
        status,
        transcript: scriptTranscript(toolUseId, tally),
        report,
        error,
        steps: 1,
        toolCalls: tally.total,
      });
    };

    const ran = await runScript(
      sandboxTargetOf(context),
      { code: script.code, timeoutMs, ...(handle ? { saved: handle.saved } : {}) },
      { onCall: call, onStep, stop: stop.signal }
    );
    await keeping.catch(() => undefined);
    const note = (): string | undefined => {
      const kept = stepsKept(tally);
      return handle && kept > 0 ? resumeNote(handle.id, kept) : undefined;
    };
    if (!ran.ok) {
      const message =
        ran.err.kind === 'op' && ran.err.message ? ran.err.message : clientFailure(ran.err).message;
      // The sandbox never said how it ended: the calls it made are still told.
      const text = tally.total
        ? `The script did not run to its end: ${message}\n\n${scriptReport({ ...NOT_FINISHED, timeoutMs }, tally, note())}`
        : `The script could not be run: ${message}`;
      await finish(stop.signal.aborted ? 'interrupted' : 'failed', text, message);
      return { ...errorResult(text), meta: meta() };
    }
    const failed = scriptFailed(ran.val);
    const report = scriptReport(ran.val, tally, failed ? note() : undefined);
    const stopped = ran.val.stopped === 'stopped' || ran.val.interrupted;
    await finish(
      stopped ? 'interrupted' : failed ? 'failed' : 'completed',
      report,
      failed ? (stopped ? 'The script was stopped.' : 'The script did not finish.') : null
    );
    return { content: [{ type: 'text', text: report }], isError: failed, meta: meta() };
  };

  return {
    def: definition(inTurnMaxMs, tasks),
    // It may act, so it runs alone and in the model's order; it is never
    // asked for itself (start-turn.ts allows it for the chat), because
    // each call inside it is decided on its own.
    timeoutMs: EXECUTE_TOOLS_TIMEOUT_MS,
    async execute(input, context: LocalToolContext) {
      // Going on from an earlier script of this chat: its kept steps, and
      // its program unless this call brings one.
      let continueFrom: string | null = null;
      let earlierCode: unknown;
      if (namesTask(input.resume)) {
        const id = String(input.resume).trim();
        const earlier = isUuid(id) ? await getDataStore().toolScriptRuns.find(id) : null;
        if (!earlier || earlier.chatId !== context.chatId) {
          return errorResult(
            'No script of this chat goes by that id. Pass the id a script’s result gave, or leave resume out to start afresh.'
          );
        }
        continueFrom = earlier.id;
        earlierCode = (await readScriptSpec(earlier.spec, chatSeal(context.cipher)))?.code;
      }
      const code = validateScriptCode(input.code ?? earlierCode);
      if (!code.ok) return errorResult(code.message);
      // The sweep starting a script again, for the call that first started it.
      const pickedUp = context.scriptPickedUp
        ? await getDataStore().toolScriptRuns.findByCall(
            { chatId: context.chatId },
            context.toolUseId ?? ''
          )
        : null;
      const background = tasks && input.background === true;
      if (background && !namesTask(input.task_id)) {
        return errorResult(
          'A background script needs a task to report to: create one with chat_task_create and pass its number as task_id.'
        );
      }
      const limit = scriptTimeLimit(input.timeoutSeconds, background, {
        defaultMs: TOOL_SCRIPT_DEFAULT_TIMEOUT_MS,
        inTurnMaxMs,
        maxMs: TOOL_SCRIPT_MAX_TIMEOUT_MS,
      });
      if (!limit.ok) return errorResult(limit.message);
      // Picked up, its time is what was left of it when it first started.
      const timeoutMs = pickedUp ? pickedUp.deadlineAt.getTime() - now() : limit.timeoutMs;
      let linked: ChatTaskView | null = null;
      if (pickedUp) {
        // Its task is already in progress: found, not started.
        const task = namesTask(input.task_id)
          ? findTask(await listTasks(context.chatId, context.cipher), input.task_id)
          : null;
        linked = task && !isFinished(task.status) ? task : null;
        if (!linked || timeoutMs < 5_000) {
          await getDataStore().toolScriptRuns.update(pickedUp.id, { status: 'interrupted' });
          const why = linked
            ? 'The service restarted while this script was running, and its time was up before it could go on.'
            : 'The task this script was working is finished; it was not started again.';
          if (linked) await settleLinkedTask(context, linked.id, errorResult(why));
          return errorResult(why);
        }
      } else if (tasks && namesTask(input.task_id)) {
        const started = await startLinkedTask(context, input.task_id);
        if (!started.ok) return started.error;
        linked = started.task;
      }
      const script: ScriptRun = {
        toolUseId: context.toolUseId ?? '',
        code: code.code,
        summary: scriptSummaryOf(input.summary),
        timeoutMs,
        linked,
        background,
        taskRef: input.task_id ?? null,
        continueFrom,
      };
      if (!linked) return work(script, context);
      if (background) {
        return startInBackground(context, linked, (own) => work(script, own), undefined, 'script');
      }
      const outcome = await work(script, context);
      await settleLinkedTask(context, linked.id, outcome);
      return outcome;
    },
  };
}

/** A run the sandbox never reported the end of. */
const NOT_FINISHED = {
  exitCode: null,
  stdout: '',
  stderr: '',
  timedOut: false,
  interrupted: true,
  truncated: false,
};
