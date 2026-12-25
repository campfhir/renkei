/**
 * Tool scripts — the I/O half behind `execute_tools` (the pure half is
 * @renkei/connector-sandbox's tool-scripts.ts; the HTTP verbs are
 * script-endpoints.ts).
 *
 * A run is a throwaway directory under the runs root, as a script over
 * staged files is (scripts.ts), holding two files: the harness and the
 * model's code. It is started the same way — the caller's own uid, an
 * environment built from nothing, a process ceiling, a wall clock that
 * kills the whole group, NO NETWORK — on this worker's own Node. What is
 * different is the pipe: the program asks for a tool call on its
 * descriptor 3 and reads the answer on its stdin, and this module hands
 * each ask to whoever started the run (`onCall`) and writes back what
 * they answer. The worker never makes a call and holds nothing that
 * could: the web app does, under the chat's own rules.
 *
 * A run ends early three ways — whoever started it says stop, its time
 * is up, it has asked for its last call — and each time the program is
 * told first (the harness rejects its calls) and given
 * TOOL_SCRIPT_STOP_GRACE_MS to return what it has, so hours of work are
 * not thrown away with the process. Only a caller that has gone away
 * takes the program with it at once: nobody is left to read an answer.
 */

import { randomUUID } from 'node:crypto';
import { chmod, chown, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  EXEC_MAX_FILE_BYTES,
  SCRIPT_MAX_PROCESSES,
  TOOL_SCRIPT_CODE_FILE,
  TOOL_SCRIPT_HARNESS,
  TOOL_SCRIPT_HEAP_MB,
  TOOL_SCRIPT_MAIN_FILE,
  TOOL_SCRIPT_MAX_CALLS,
  TOOL_SCRIPT_MAX_CONCURRENT_RUNS,
  TOOL_SCRIPT_MAX_MESSAGE_BYTES,
  TOOL_SCRIPT_MAX_RUNS_PER_CALLER,
  TOOL_SCRIPT_MAX_STEPS,
  TOOL_SCRIPT_SAVED_FILE,
  TOOL_SCRIPT_STOP_GRACE_MS,
  TOOL_SCRIPT_STOP_REASONS,
  parseToolScriptRequest,
  toolScriptAnswerLine,
  toolScriptStopLine,
  type ToolScriptAnswer,
  type ToolScriptStep,
  type ToolScriptStop,
} from '@renkei/connector-sandbox';
import { actorAttrs } from '@renkei/db';
import type * as store from './store';
import { ScriptRunError, removeRunDir } from './scripts';
import {
  identityFor,
  runProcess,
  type ExecIdentity,
  type NetworkIsolation,
  type RunResult,
} from './workspaces';
import { logger } from './logger';

export interface ToolScriptRunnerDeps {
  /** The directory runs are made under, shared with scripts over staged files. */
  runsRoot: string;
  /** The Node a run starts on; this worker's own. */
  node: string;
  /** How a run is started with no network; null runs it on the container's network. */
  networkIsolation: NetworkIsolation | null;
  /** How long a program asked to stop has to wrap up; TOOL_SCRIPT_STOP_GRACE_MS unless a test says. */
  stopGraceMs?: number;
  /** Tool calls one program may make; TOOL_SCRIPT_MAX_CALLS unless a test says. */
  maxCalls?: number;
}

export interface ToolScriptCall {
  id: number;
  tool: string;
  args: Record<string, unknown>;
  /** The step of the program the call was made in, when it names its steps. */
  step: string | null;
}

export interface ToolScriptRunInput {
  code: string;
  timeoutMs: number;
  /**
   * What an earlier run of this program kept at its checkpoints, by step
   * key: those steps hand back their value without running again.
   */
  saved?: Record<string, unknown>;
  /** A step of the program started, ended, or was taken from `saved`. */
  onStep?(step: ToolScriptStep): void;
  /** The caller went away: the program is killed at once. */
  signal?: AbortSignal;
  /** The caller asks it to stop: the program is told, and has the grace to wrap up. */
  stop?: AbortSignal;
  /** The program is about to start: past every refusal. */
  onStarted?(): void;
  /** One tool call the program asked for; resolves with what it is told. */
  onCall(call: ToolScriptCall): Promise<ToolScriptAnswer>;
}

export interface ToolScriptRunOutcome extends RunResult {
  timeoutMs: number;
  /** Why it was asked to stop before it was done; null when it ran its course. */
  stopped: ToolScriptStop | null;
  /** What the program returned, when it returned something. */
  returned: { value: unknown } | null;
  /** Tool calls it asked for. */
  calls: number;
  networkIsolated: boolean;
  uidIsolated: boolean;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * The prelude a program runs behind: its process and file-size ceilings
 * and no core dumps, then Node with its heap bounded. No address-space
 * ceiling as Python has: V8 reserves far more than it uses and would not
 * start under one, so the heap flag is what holds it. The process ceiling
 * counts threads, per uid: it is set only where the run has a uid of its
 * own, or Node's own threads would be refused on a uid that is busy with
 * other things (an unprivileged worker's).
 */
export function toolScriptCommand(node: string, ownUid: boolean): string {
  const fileKb = Math.floor(EXEC_MAX_FILE_BYTES / 1024);
  return (
    `ulimit ${ownUid ? `-u ${SCRIPT_MAX_PROCESSES} ` : ''}-f ${fileKb} -c 0 2>/dev/null\n` +
    `exec ${shellQuote(node)} --max-old-space-size=${TOOL_SCRIPT_HEAP_MB} ${TOOL_SCRIPT_MAIN_FILE}`
  );
}

async function chownIf(path: string, identity: ExecIdentity | null): Promise<void> {
  if (identity) await chown(path, identity.uid, identity.gid);
}

export class ToolScriptRunner {
  private readonly busy = new Map<string, number>();
  private inFlight = 0;

  constructor(private readonly deps: ToolScriptRunnerDeps) {}

  /**
   * The runs root as scripts.ts's `prepare` leaves it — traversable by
   * every caller's uid, listable by none — with what a previous process
   * left behind removed. Its own, because a worker with no Python has no
   * other runner to make the directory.
   */
  async prepare(): Promise<void> {
    await mkdir(this.deps.runsRoot, { recursive: true, mode: 0o711 });
    await chmod(this.deps.runsRoot, 0o711);
    for (const entry of await readdir(this.deps.runsRoot)) {
      await removeRunDir(join(this.deps.runsRoot, entry));
    }
  }

  async run(target: store.SandboxTarget, input: ToolScriptRunInput): Promise<ToolScriptRunOutcome> {
    const key = target.subject;
    const own = this.busy.get(key) ?? 0;
    if (own >= TOOL_SCRIPT_MAX_RUNS_PER_CALLER) {
      throw new ScriptRunError({
        type: 'busy',
        message: `${own} tool scripts of yours are already running; wait for one to finish, or stop one.`,
      });
    }
    if (this.inFlight >= TOOL_SCRIPT_MAX_CONCURRENT_RUNS) {
      throw new ScriptRunError({
        type: 'busy',
        message: 'The sandbox is running as many scripts as it can right now; try again shortly.',
      });
    }
    this.busy.set(key, own + 1);
    this.inFlight += 1;
    const runDir = join(this.deps.runsRoot, randomUUID());
    try {
      return await this.runIn(runDir, target, input);
    } finally {
      const left = (this.busy.get(key) ?? 1) - 1;
      if (left > 0) this.busy.set(key, left);
      else this.busy.delete(key);
      this.inFlight -= 1;
      await removeRunDir(runDir).catch(async (error: unknown) => {
        logger.warn(
          'the run directory of a tool script of {actor} could not be removed; it is left on disk at {dir}: {error}',
          {
            component: 'worker-sandbox/tool-scripts',
            ...(await actorAttrs(target.subject)),
            dir: runDir,
            error: error instanceof Error ? error.message : String(error),
          }
        );
      });
    }
  }

  private async runIn(
    runDir: string,
    target: store.SandboxTarget,
    input: ToolScriptRunInput
  ): Promise<ToolScriptRunOutcome> {
    const identity = identityFor(target);
    const home = join(runDir, 'home');
    await mkdir(runDir, { recursive: true, mode: 0o700 });
    await mkdir(home, { mode: 0o700 });
    await mkdir(join(home, 'tmp'), { mode: 0o700 });
    await writeFile(join(runDir, TOOL_SCRIPT_MAIN_FILE), TOOL_SCRIPT_HARNESS, { mode: 0o400 });
    await writeFile(join(runDir, TOOL_SCRIPT_CODE_FILE), input.code, { mode: 0o400 });
    await writeFile(join(runDir, TOOL_SCRIPT_SAVED_FILE), JSON.stringify(input.saved ?? {}), {
      mode: 0o400,
    });
    for (const path of [
      join(home, 'tmp'),
      home,
      join(runDir, TOOL_SCRIPT_MAIN_FILE),
      join(runDir, TOOL_SCRIPT_CODE_FILE),
      join(runDir, TOOL_SCRIPT_SAVED_FILE),
      runDir,
    ]) {
      await chownIf(path, identity);
    }

    // `netns` is made as root before the drop, so it needs an identity.
    const networkIsolation =
      this.deps.networkIsolation === 'netns' && identity === null
        ? null
        : this.deps.networkIsolation;
    const graceMs = this.deps.stopGraceMs ?? TOOL_SCRIPT_STOP_GRACE_MS;
    const maxCalls = this.deps.maxCalls ?? TOOL_SCRIPT_MAX_CALLS;
    let calls = 0;
    let steps = 0;
    let returned: { value: unknown } | null = null;
    // Asked to stop, once: the program is told, and killed only if it is
    // still there when the grace is over.
    let asked: ToolScriptStop | null = null;
    let tell: ((why: ToolScriptStop) => void) | null = null;
    const ask = (why: ToolScriptStop): void => {
      if (asked !== null) return;
      asked = why;
      tell?.(why);
    };
    const clock = setTimeout(() => ask('time'), input.timeoutMs);
    const onStop = (): void => ask('stopped');
    if (input.stop?.aborted) onStop();
    else input.stop?.addEventListener('abort', onStop, { once: true });
    input.onStarted?.();
    const result = await runProcess(
      {
        cwd: runDir,
        home,
        identity,
        env: { TMPDIR: join(home, 'tmp'), NODE_NO_WARNINGS: '1' },
        // The clock above asks first; this one is for a program that does not listen.
        timeoutMs: input.timeoutMs + 2 * graceMs,
        signal: input.signal,
        networkIsolation,
        channel: {
          maxLineBytes: TOOL_SCRIPT_MAX_MESSAGE_BYTES,
          onOpen: (send, stop) => {
            tell = (why) => {
              send(toolScriptStopLine(why));
              setTimeout(() => stop(TOOL_SCRIPT_STOP_REASONS[why]), graceMs).unref();
            };
            if (asked !== null) tell(asked);
          },
          onLine: (line, send) => {
            const request = parseToolScriptRequest(line);
            if (!request) return;
            if (request.kind === 'return') {
              returned = { value: request.value };
              return;
            }
            if (request.kind === 'step') {
              // Past the ceiling a step still runs; it is only not told of.
              if (request.step.state === 'working' || request.step.state === 'kept') steps += 1;
              if (steps <= TOOL_SCRIPT_MAX_STEPS) input.onStep?.(request.step);
              return;
            }
            // A call asked for after the stop is not made: the harness has
            // already rejected it, or is about to.
            if (asked !== null) return;
            calls += 1;
            if (calls > maxCalls) {
              ask('calls');
              return;
            }
            void input
              .onCall(request)
              .catch((error: unknown): ToolScriptAnswer => ({
                text: `${request.tool} could not be called: ${error instanceof Error ? error.message : String(error)}`,
                data: null,
                isError: true,
              }))
              .then((answer) => send(toolScriptAnswerLine(request.id, answer)));
          },
        },
      },
      'bash',
      ['-c', toolScriptCommand(this.deps.node, identity !== null)]
    );
    clearTimeout(clock);
    input.stop?.removeEventListener('abort', onStop);
    const stopped: ToolScriptStop | null = asked;
    return {
      ...result,
      timedOut: result.timedOut || stopped === 'time',
      interrupted: result.interrupted || stopped === 'stopped',
      timeoutMs: input.timeoutMs,
      stopped,
      returned,
      calls: Math.min(calls, maxCalls),
      networkIsolated: networkIsolation !== null,
      uidIsolated: identity !== null,
    };
  }
}
