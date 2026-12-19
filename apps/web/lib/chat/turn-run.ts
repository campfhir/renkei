/**
 * One turn's session: what the loop in turn-runner.ts and its two halves
 * (the model call, the tool round) share while the turn runs — its rows,
 * its counters, the tools it may call, the signal that stops it — and the
 * few ways it writes to the rows and the stream.
 *
 * It is one plain object, `TurnRun`, and the functions here take it. The
 * row in hand (`assistant`) and what has streamed into it (`blocks`) are
 * replaced as the turn goes on, so code reads them off `run` where it uses
 * them, never from a copy taken earlier; everything that replaces them is
 * here (startNextAssistant) or says so where it does.
 */

import type { LlmContentBlock, LlmMessage, LlmToolDef, PromptSection } from '@renkei/agent-llm';
import type { ChatStreamEvent } from './stream-events';
import { toChatBlock, type MessageStatus } from './views';
import {
  initialTurnState,
  turnReducer,
  type TurnAction,
  type TurnState,
} from './turn-runner.model';
import type {
  ArtifactFile,
  SuspendedTurn,
  TurnInput,
  TurnLimits,
  TurnOutcome,
  TurnRunResult,
  TurnRunnerDeps,
  TurnStore,
} from './turn-runner';

export type TurnLog = NonNullable<TurnRunnerDeps['log']>;
type AssistantRow = TurnInput['assistantMessage'];

export interface TurnRun {
  readonly deps: TurnRunnerDeps;
  readonly input: TurnInput;
  readonly limits: TurnLimits;
  readonly now: () => number;
  readonly log: TurnLog;
  /** Tool names that only read; see TurnRunnerDeps.readOnlyTools. */
  readonly readOnlyTools: ReadonlySet<string>;
  readonly concurrentTools: ReadonlySet<string>;
  readonly widgetResourceUris: ReadonlyMap<string, string>;
  /** Tools whose ask the person may not answer Always to (TurnPermissions.locked). */
  readonly locked: ReadonlySet<string>;
  /**
   * Stop and shutdown, the two ways a turn is told to stop, as one signal:
   * every tool call of the turn runs with it, and every wait the loop has
   * no other way out of — the model call, a tool round, a prelude step, a
   * permission ask — ends on it. Which of the two it was is stopReason's.
   */
  readonly signal: AbortSignal;

  /** The turn's counters and every rule that reads them (turn-runner.model.ts). */
  turn: TurnState;
  /** The conversation the next request sends: prior turns' history, then this turn's rows. */
  messages: LlmMessage[];
  /** How much of `messages` is prior turns' history; replaced with it when an overflow is recovered. */
  historyLength: number;
  system: string;
  /** `system` in its parts, for the usage breakdown; null when the caller gave none. */
  systemSections: PromptSection[] | null;
  /** The assistant row the reply streams into; a fresh one after each round. */
  assistant: AssistantRow;
  /** What has streamed into `assistant` so far. */
  blocks: LlmContentBlock[];
  /** Whether `blocks` changed since the row was last saved. */
  dirty: boolean;
  /**
   * What the loop is doing right now ('model', 'tool:<names>',
   * 'permission:<name>'), for the heartbeat to keep — see
   * TurnStore.heartbeat. Read on every tick, so it says what was in flight
   * when the tick fired.
   */
  stage: string | null;
  totals: { inputTokens: number; outputTokens: number };
  /** What the turn has shown the model of tools' files so far, against the limits. */
  attachmentBudget: { blocks: number; base64Chars: number };
  /**
   * The tools that may RUN: what was offered, grown as find_tools
   * (tool-discovery.ts) surfaces more of the chat's enabled connectors, or
   * as the model calls one from memory. Every discovery is callable from
   * the very next reply on. Earlier turns' discoveries arrive already in
   * deps.tools (start-turn.ts recalls them from the history).
   */
  activeTools: LlmToolDef[];
  activeToolNames: Set<string>;
  discoverableByName: ReadonlyMap<string, LlmToolDef>;
  /**
   * The tools SENT. A model that takes deferred tools is sent the same
   * list on every request of the chat: what is offered up front, then
   * every discoverable tool deferred (find_tools surfaces them with
   * tool_reference blocks). Growing the list as tools are found would
   * change what a thinking block was signed against, and the models that
   * check it refuse the request. Otherwise this is `activeTools` itself.
   */
  requestTools: LlmToolDef[];
  /** The deferred part of `requestTools`, or null for a model that takes none. */
  deferredTools: LlmToolDef[] | null;
  /** The last save of `assistant`, which the next one waits for — see flush. */
  saving: Promise<void>;
  /** The heartbeat, which is also the flush timer. */
  timer: ReturnType<typeof setInterval>;
}

/**
 * Opens the turn's session: its state as `input` hands it over (a resumed
 * turn's counters included), the heartbeat started, and Stop and shutdown
 * wired to its signal.
 */
export function openTurnRun(deps: TurnRunnerDeps, input: TurnInput, limits: TurnLimits): TurnRun {
  const now = deps.now ?? (() => Date.now());
  const readOnlyTools = deps.readOnlyTools ?? new Set<string>();
  const activeTools: LlmToolDef[] = [...deps.tools];
  const discoverable = deps.discoverableTools ?? [];
  const discoverableByName = new Map(discoverable.map((tool) => [tool.name, tool] as const));
  const deferredTools = deps.llm.deferTools
    ? [...discoverable]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((tool) => ({ ...tool, deferred: true }))
    : null;
  const abort = new AbortController();
  let tick = 0;

  const run: TurnRun = {
    deps,
    input,
    limits,
    now,
    log: deps.log ?? (() => {}),
    readOnlyTools,
    concurrentTools: deps.concurrentTools ?? new Set<string>(),
    widgetResourceUris: deps.widgetResourceUris ?? new Map<string, string>(),
    locked: deps.permissions?.locked ?? new Set<string>(),
    signal: abort.signal,
    turn: initialTurnState(
      {
        maxIterations: limits.maxIterations,
        permissionWaitMs: limits.permissionWaitMs,
        readOnlyTools,
        permissions: deps.permissions ?? null,
        autoContinue: deps.autoContinue ?? null,
      },
      { nowMs: now(), wallClockMs: limits.wallClockMs, resume: input.resume }
    ),
    messages: [...input.history],
    historyLength: input.history.length,
    system: input.system,
    systemSections: input.systemSections ?? null,
    assistant: input.assistantMessage,
    blocks: [],
    dirty: false,
    stage: null,
    totals: {
      inputTokens: input.resume?.inputTokens ?? 0,
      outputTokens: input.resume?.outputTokens ?? 0,
    },
    attachmentBudget: { blocks: 0, base64Chars: 0 },
    activeTools,
    activeToolNames: new Set(activeTools.map((tool) => tool.name)),
    discoverableByName,
    deferredTools,
    requestTools: deferredTools
      ? [...deps.tools.filter((tool) => !discoverableByName.has(tool.name)), ...deferredTools]
      : activeTools,
    saving: Promise.resolve(),
    // The first tick comes a flushMs from now, with `run` long assigned.
    timer: setInterval(() => beat(run, (tick += 1)), limits.flushMs),
  };

  deps.channel.onCancel(() => abort.abort());
  if (deps.suspendSignal?.aborted) abort.abort();
  else deps.suspendSignal?.addEventListener('abort', () => abort.abort(), { once: true });
  return run;
}

/**
 * One tick of the heartbeat, which doubles as the flush timer: liveness and
 * durability on the same cadence, and a cancel from another replica read
 * on the way.
 */
function beat(run: TurnRun, tick: number): void {
  if (run.dirty) flush(run).catch(() => {});
  if (tick % 8 !== 0) return;
  // A failed heartbeat is skipped, not thrown: the next tick tries again,
  // and an unhandled rejection here would take the server down.
  void run.deps.store
    .heartbeat(run.turn.iterations, run.stage)
    .then((requested) => {
      if (requested) run.deps.channel.requestCancel();
    })
    .catch(() => {});
}

/** What happened, folded into the turn's counters (turn-runner.model.ts). */
export function dispatch(run: TurnRun, action: TurnAction): void {
  run.turn = turnReducer(run.turn, action);
}

export function emit(run: TurnRun, event: ChatStreamEvent): void {
  run.deps.channel.emit(event);
}

/**
 * Why the turn must stop now, or null while it may go on. Shutdown wins
 * when both came: the turn is then left for a resume, which reads the
 * Stop off the row and ends it there. Stop pressed on another replica
 * arrives through the heartbeat, which raises it on the channel.
 */
export function stopReason(run: TurnRun): 'suspended' | 'canceled' | null {
  return run.deps.suspendSignal?.aborted
    ? 'suspended'
    : run.deps.channel.cancelRequested
      ? 'canceled'
      : null;
}

/** A tool the model may call from the next reply on. */
export function activate(run: TurnRun, tool: LlmToolDef): void {
  if (run.activeToolNames.has(tool.name)) return;
  run.activeToolNames.add(tool.name);
  run.activeTools.push(tool);
}

/**
 * Saves what has streamed into the assistant row. Saves land in the order
 * they were made: the timer's save of what has streamed so far can still
 * be writing when the finished reply is saved, and landing after it would
 * put the streamed blocks back (a tool call's `{}` placeholder in place of
 * its arguments). Each save waits for the one before it, whether that one
 * worked or not.
 */
export function flush(
  run: TurnRun,
  patch: Parameters<TurnStore['flushAssistant']>[2] = {}
): Promise<void> {
  run.dirty = false;
  const { id } = run.assistant;
  const snapshot = run.blocks;
  const save = run.saving
    .catch(() => {})
    .then(() => run.deps.store.flushAssistant(id, snapshot, patch));
  run.saving = save;
  return save;
}

/**
 * The one way a turn finishes. `row` is how the assistant row in hand
 * ends when the turn ends before it was saved — streaming, or opened and
 * not yet asked — or null when it is already saved (a reply that called
 * no tool, a tool round) and stays as it is. A crash calls this again
 * after a failed save, with 'failed': the row is saved and announced
 * again, so the open thread ends up showing what the database holds.
 */
export async function endTurn(
  run: TurnRun,
  status: TurnOutcome['status'],
  error: string | null,
  row: MessageStatus | null
): Promise<TurnOutcome> {
  clearInterval(run.timer);
  if (row !== null) {
    await flush(run, { status: row, error });
    emit(run, {
      type: 'message_end',
      messageId: run.assistant.id,
      status: row,
      stopReason: null,
      usage: null,
      error,
    });
  }
  const outcome: TurnOutcome = { status, error, iterations: run.turn.iterations, ...run.totals };
  await run.deps.store.finishTurn(outcome);
  emit(run, { type: 'turn_end', turnId: run.input.turnId, status, error });
  run.deps.channel.close();
  return outcome;
}

/**
 * The way out on shutdown: what streamed so far is kept on the row (a
 * resume resets a half-streamed reply anyway), the turn row is marked
 * suspended, and no turn_end is announced — the turn is not over. The
 * channel closes so a stream watching it in this process falls back to
 * the rows, where the resumed turn's progress lands.
 */
export async function finalizeSuspended(run: TurnRun): Promise<SuspendedTurn> {
  clearInterval(run.timer);
  if (run.dirty) {
    try {
      await flush(run);
    } catch (error) {
      run.log(
        '{actor}\'s reply in chat "{chat}" was not saved as the process went down; the resume asks the model again: {error}',
        { error: errorMessage(error) }
      );
    }
  }
  await run.deps.store.suspendTurn(run.turn.iterations);
  run.log(
    '{actor}\'s turn in chat "{chat}" was left for another process to resume, as this one went down',
    { iterations: run.turn.iterations },
    'info'
  );
  run.deps.channel.close();
  return { status: 'suspended', error: null, iterations: run.turn.iterations, ...run.totals };
}

/** The way out for a stop that came while nothing was streaming. */
export function leave(run: TurnRun, reason: 'suspended' | 'canceled'): Promise<TurnRunResult> {
  return reason === 'suspended'
    ? finalizeSuspended(run)
    : endTurn(run, 'canceled', null, 'canceled');
}

/** Tells the stream the assistant row in hand has opened. */
export function announceAssistant(run: TurnRun): void {
  const { assistant, deps } = run;
  emit(run, {
    type: 'message_start',
    messageId: assistant.id,
    turnId: run.input.turnId,
    seq: assistant.seq,
    role: 'assistant',
    kind: 'assistant',
    llmModelId: deps.llm.modelConfigId,
    provider: deps.llm.providerName,
    model: deps.llm.model,
    createdAt: assistant.createdAt.toISOString(),
  });
}

/**
 * A user-role row the runner writes itself, finished as it is written:
 * stored, streamed whole (start, every block, end) and pushed into the
 * conversation the next request sends.
 */
async function appendUserRow(
  run: TurnRun,
  kind: 'tool_results' | 'nudge',
  rowBlocks: LlmContentBlock[]
): Promise<{ id: string; seq: number; createdAt: Date }> {
  const row = await run.deps.store.appendMessage({
    role: 'user',
    kind,
    status: 'complete',
    blocks: rowBlocks,
  });
  emit(run, {
    type: 'message_start',
    messageId: row.id,
    turnId: run.input.turnId,
    seq: row.seq,
    role: 'user',
    kind,
    llmModelId: null,
    provider: null,
    model: null,
    createdAt: row.createdAt.toISOString(),
  });
  rowBlocks.forEach((block, index) => {
    emit(run, { type: 'block_start', messageId: row.id, index, block: toChatBlock(block) });
    emit(run, { type: 'block_stop', messageId: row.id, index });
  });
  emit(run, {
    type: 'message_end',
    messageId: row.id,
    status: 'complete',
    stopReason: null,
    usage: null,
    error: null,
  });
  run.messages.push({ role: 'user', content: rowBlocks });
  return row;
}

/**
 * The tool_results row after a round: stored, streamed, pushed into the
 * conversation, and the files it carried kept.
 */
export async function appendResultsRow(
  run: TurnRun,
  resultBlocks: LlmContentBlock[],
  produced: ArtifactFile[]
): Promise<void> {
  const resultsRow = await appendUserRow(run, 'tool_results', resultBlocks);
  if (produced.length === 0) return;
  try {
    for (const artifact of await run.deps.store.storeArtifacts(resultsRow.id, produced)) {
      emit(run, { type: 'artifact', messageId: resultsRow.id, attachment: artifact });
    }
  } catch (error) {
    // A file that could not be kept is not a reason to stop answering.
    run.log(
      'a file a tool made in {actor}\'s chat "{chat}" was not kept; the reply went on without it: {error}',
      { error: errorMessage(error) }
    );
  }
}

/**
 * A word to the model in the person's place — Auto mode's to carry on, or
 * the runner's after a reply that said nothing: a user-role row stored,
 * streamed and pushed into the conversation like a prompt, but of kind
 * 'nudge', so the thread shows it as a note rather than as something the
 * person typed.
 */
export async function appendNudgeRow(run: TurnRun, text: string): Promise<void> {
  await appendUserRow(run, 'nudge', [{ type: 'text', text }]);
}

/** A fresh assistant row for the next reply, announced. */
export async function startNextAssistant(run: TurnRun): Promise<void> {
  run.assistant = await run.deps.store.appendMessage({
    role: 'assistant',
    kind: 'assistant',
    status: 'streaming',
    blocks: [],
  });
  run.blocks = [];
  run.dirty = false;
  announceAssistant(run);
}

/** What untilAborted answers when the signal won. */
export const ABORTED: unique symbol = Symbol('aborted');

/**
 * `work`'s answer, or ABORTED the moment `signal` aborts (at once if it
 * already has), whichever comes first. The work is not stopped — it is
 * told through the signal, and one that ignores it runs on orphaned — and
 * its later failure is swallowed rather than left unhandled. The listener
 * goes as soon as the race is decided, so a turn of many rounds does not
 * collect one per round.
 */
export function untilAborted<T>(
  work: Promise<T>,
  signal: AbortSignal
): Promise<T | typeof ABORTED> {
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve(ABORTED);
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function clip(text: string, max: number): string {
  return text.length > max
    ? `${text.slice(0, max)}\n…[${text.length - max} more characters clipped]`
    : text;
}

/** What a caught value says, for a log line or a tool's error text. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
