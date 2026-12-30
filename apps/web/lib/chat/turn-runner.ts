/**
 * One turn of the chat: the model answers, calls tools, answers again,
 * until it stops calling tools or a limit says enough.
 *
 * Everything the loop touches is behind an interface — the model (any
 * LlmProvider, via streamOrComplete), the tools (an McpClient and the
 * local set), the rows (TurnStore), the live channel — so the loop is
 * tested against fakes and the same code runs for real. The loop itself
 * is deliberately plain:
 *
 *   stream the reply into the current assistant row, mirroring every
 *   event to the channel and flushing the row on a timer;
 *   if the reply ended with tool calls, run them — reads side by side,
 *   anything that acts alone and in order, and only once the owner has
 *   allowed it (below) — store the results as a user-role `tool_results`
 *   row, open a fresh assistant row, and go again;
 *   if the reply said nothing at all — no text, no tool call, just a
 *   thought — quietly ask the model to try again rather than finish on
 *   it, up to MAX_SILENT_RETRIES times, whatever stopped it;
 *   otherwise finish.
 *
 * What the loop decides at each of those steps — whether the next call may
 * go out, what a reply leads to, whether a failed call is tried again,
 * which tool calls are refused, asked about or run — is
 * turn-runner.model.ts's: the loop dispatches what happened and reads the
 * answer, and those rules are tested there, without the loop.
 *
 * Where the rest lives: the turn's state and the helpers every step
 * shares (emit, flush, endTurn, the row appends) are turn-run.ts's; one
 * model call is turn-model-call.ts (what a streamed event draws:
 * turn-stream.ts); one round of tool calls is turn-tool-round.ts (what
 * a result becomes: turn-tool-results.ts). Each says how it ended, and
 * the loop below decides what that ending does.
 *
 * Permission. A call that changes something — anything the catalog does
 * not vouch for as read-only — is not run until the person says so. The
 * runner writes the ask to the turn row (store.requestToolPermission,
 * which also raises the notification), announces it on the stream, and
 * waits: for the channel (the decision route, same process), for the row
 * (any replica, polled), for Stop, or for the clock. "Always" is the
 * person's standing answer for that tool name, kept in their preferences
 * by the route and honoured here for the rest of the turn; "deny" and a
 * timeout feed the model a refusal in place of a result, so it can say
 * so rather than pretend. The wait does not count against the turn's
 * wall clock — a person away from their desk is not the model being
 * slow — but has a budget of its own, permissionWaitMs, shared by every
 * ask in the turn.
 *
 * Cancel is checked between chunks (the channel aborts the in-flight
 * request) and between tool calls (the heartbeat reads the row, so a
 * cancel clicked on another replica lands within a flush interval).
 *
 * Shutdown (deps.suspendSignal, lib/shutdown.ts) is a third way out: the
 * process is going down, so the turn stops where it is — the in-flight
 * model call aborted, a tool round or a permission wait walked away
 * from — and marks its row suspended (store.suspendTurn) for another
 * process to pick up. Nothing is finished: the rows stay `running` and
 * `streaming`, which is exactly what a resume (turn-recovery.ts) reads
 * to work out where it was, and `input.resume` is how that resume hands
 * the loop its counters back. A crash marks nothing and leaves the same
 * rows behind, with a heartbeat that goes stale; the recovery sweep reads
 * that the same way, and the janitor is the backstop when no process is
 * there to resume it at all.
 */

import type { ArtifactSource } from './artifact-source';
import {
  type InputBucket,
  type LlmContentBlock,
  type LlmErrorKind,
  type LlmMessage,
  type LlmToolDef,
  type LlmUsage,
  type PromptSection,
  type ResolvedLlm,
} from '@renkei/agent-llm';
import type { LlmCallModel } from '@renkei/agents/runs';
import { randomUUID } from 'node:crypto';
import {
  ABORTED,
  activate,
  announceAssistant,
  appendNudgeRow,
  appendResultsRow,
  clip,
  dispatch,
  emit,
  endTurn,
  errorMessage,
  finalizeSuspended,
  flush,
  leave,
  openTurnRun,
  startNextAssistant,
  stopReason,
  untilAborted,
} from './turn-run';
import { callModel } from './turn-model-call';
import { runToolRound } from './turn-tool-round';
import { textOfResult } from './turn-tool-results';
import type { McpClient, McpToolResult } from '@renkei/mcp-client';
import type { LocalToolContext, LocalToolSet } from './local-tools';
import type { ArtifactDigest } from './artifact-digest-input';
import type { TurnChannel } from './turn-events';
import type { AttachmentView, PendingToolPermission, ToolPermissionDecision } from './views';
import { toChatBlock } from './views';
import type { MessageStatus, MessageTiming, TurnStatus } from './views';
import {
  MAX_SILENT_RETRIES,
  OUT_OF_TIME_ERROR,
  beforeCall,
  type AutoContinue,
  type TurnPermissions,
  type TurnResumeSeed,
} from './turn-runner.model';

// What the turn decides lives in turn-runner.model.ts; these were always
// imported from here.
export {
  MAX_SILENT_RETRIES,
  PERMISSION_BLOCKED_RESULT,
  PERMISSION_DENIED_RESULT,
  PERMISSION_TIMEOUT_RESULT,
  RESUMED_TURN_MIN_BUDGET_MS,
  TOOL_CALL_TRUNCATED_RESULT,
  previewOnlyResult,
} from './turn-runner.model';
export type { AutoContinue, TurnPermissions, TurnResumeSeed } from './turn-runner.model';
// What a tool's answer becomes lives in turn-tool-results.ts and
// turn-tool-round.ts; these were always imported from here.
export {
  artifactsOfMeta,
  attachmentBlocksOfMeta,
  discoveredToolsOfMeta,
  textOfResult,
  toolGroups,
} from './turn-tool-results';
export { localToolTimedOutResult } from './turn-tool-round';

export interface TurnStore {
  /** Appends a row at the chat's next seq; returns its id, seq and time. */
  appendMessage(input: {
    role: 'user' | 'assistant';
    kind: 'assistant' | 'tool_results' | 'nudge';
    status: MessageStatus;
    blocks: LlmContentBlock[];
  }): Promise<{ id: string; seq: number; createdAt: Date }>;
  flushAssistant(
    id: string,
    blocks: LlmContentBlock[],
    patch: {
      status?: MessageStatus;
      stopReason?: string | null;
      usage?: LlmUsage | null;
      timing?: MessageTiming | null;
      error?: string | null;
    }
  ): Promise<void>;
  /**
   * Refreshes the turn's liveness; true when a cancel was requested.
   * `stage` is what the loop is doing right now ('model', 'tool:<name>'),
   * null between rounds — persisted so a turn that never comes back says
   * where it was stuck, not just that it stopped.
   */
  heartbeat(iterations: number, stage: string | null): Promise<boolean>;
  finishTurn(outcome: TurnOutcome): Promise<void>;
  /**
   * The turn is still running but this process is leaving it: marks the
   * row suspended (stage cleared, iterations kept) for a resuming process
   * to claim. The turn's status stays `running` — one running turn per
   * chat still holds, since the turn is not over.
   */
  suspendTurn(iterations: number): Promise<void>;
  /** `model` is what spent it when not the turn's own (a sub-agent's model); absent, the turn's. */
  recordUsage(usage: LlmUsage, model?: LlmCallModel | null, durationMs?: number): Promise<void>;
  /**
   * Keeps the files a tool round handed back, hung off the results row;
   * returns what was kept (an unconfigured store keeps nothing).
   */
  storeArtifacts(messageId: string, files: ArtifactFile[]): Promise<AttachmentView[]>;
  /**
   * Parks the turn behind this call: the ask goes on the turn row (where
   * a reload, a reconnect or another replica finds it) and out as a
   * notification for a person who is not looking. `input` is for the
   * notification's wording only; the row keeps the ids.
   */
  requestToolPermission(ask: PendingToolPermission & { input: unknown }): Promise<void>;
  /** The answer on the row for this ask, or null while it is still open. */
  readToolPermission(toolUseId: string): Promise<ToolPermissionDecision | null>;
  /** Nothing pending any more — answered, timed out, or the turn is over. */
  clearToolPermission(): Promise<void>;
}

/** A file a tool produced, as it came back in `_meta.renkeiDocuments`. */
export interface ArtifactFile {
  filename: string;
  mediaType: string;
  dataBase64: string;
  /** The summary and keywords the model gave with it (artifact-digest-input.ts), when it did. */
  digest?: ArtifactDigest | null;
  /** Where the tool copied it from (artifact-source.ts), when it came from a person's drive. */
  source?: ArtifactSource | null;
}

export interface TurnOutcome {
  status: Exclude<TurnStatus, 'running'>;
  error: string | null;
  iterations: number;
  inputTokens: number;
  outputTokens: number;
}

/**
 * The loop left the turn running for another process (deps.suspendSignal
 * fired): its row is marked suspended, not finished, and the counters
 * here are what it had reached. Never passed to finishTurn.
 */
export interface SuspendedTurn {
  status: 'suspended';
  error: null;
  iterations: number;
  inputTokens: number;
  outputTokens: number;
}

export type TurnRunResult = TurnOutcome | SuspendedTurn;

export interface TurnLimits {
  wallClockMs: number;
  maxIterations: number;
  flushMs: number;
  toolTimeoutMs: number;
  /**
   * How many read-only tool calls of one round run at once. A reply that
   * searches three ways at once waits for the slowest search, not the sum;
   * calls that act never share a slot, except several calls of a tool
   * declared concurrent (sub-agents), which share one under the same
   * width (see toolGroups).
   */
  toolConcurrency: number;
  /** Tool results longer than this are clipped before they reach the model. */
  toolResultMaxChars: number;
  attachmentMaxBlocks: number;
  attachmentMaxBase64Chars: number;
  /**
   * How long, in total across the turn, the runner waits for the person
   * to allow or deny the calls that need asking. Not part of wallClockMs
   * (the wait is theirs, not the model's); an ask still open when this
   * runs out is answered 'timeout' and the model told the call was not
   * made.
   */
  permissionWaitMs: number;
  /** How often the row is re-read for an answer from another replica. */
  permissionPollMs: number;
}

export const DEFAULT_TURN_LIMITS: TurnLimits = {
  wallClockMs: 10 * 60_000,
  maxIterations: 25,
  flushMs: 250,
  toolTimeoutMs: 120_000,
  toolConcurrency: 4,
  toolResultMaxChars: 60_000,
  attachmentMaxBlocks: 2,
  attachmentMaxBase64Chars: 6_000_000,
  permissionWaitMs: 60 * 60_000,
  permissionPollMs: 2_000,
};

/** What the runner tells the model in its own place when this happens. */
export const SILENT_REPLY_NUDGE =
  'Your last reply stopped without saying anything to the person or calling a tool — it only got as far as thinking. Answer them directly now.';

export interface TurnRunnerDeps {
  llm: ResolvedLlm;
  tools: LlmToolDef[];
  mcp: McpClient | null;
  localTools: LocalToolSet;
  localContext: LocalToolContext;
  /**
   * Tool names that only read (the catalog's `kind`, a local tool's
   * `readOnly`). Only these may run beside each other; a name absent here
   * is taken to act, and runs alone. Omitted means every call runs alone.
   */
  readOnlyTools?: ReadonlySet<string>;
  /**
   * Tool names that act but whose calls in one round do not depend on
   * each other (a local tool's `concurrent`: code_delegate). Consecutive
   * calls of these run beside each other, each asked for first as any
   * acting call is. Omitted means none.
   */
  concurrentTools?: ReadonlySet<string>;
  /**
   * The MCP Apps widget each tool's result renders as, by tool name
   * (tool-surface.ts's `ChatToolSurface.widgetResourceUris`). A call whose
   * name is a key here has its outcome's `structuredContent` and this
   * resourceUri stamped onto its tool_result block, so the thread renders
   * the card instead of the result's raw text. Omitted means no tool has
   * one — every result renders as plain text.
   */
  widgetResourceUris?: ReadonlyMap<string, string>;
  /**
   * Tools the chat has enabled but does not offer up front (tool-surface.ts's
   * `discoverable`). A call the model makes to one of these by name — from
   * memory of an earlier turn, its schema absent from this request — puts the
   * tool in the active set, so the reply that follows has its schema.
   */
  discoverableTools?: LlmToolDef[];
  /** See TurnPermissions; omitted means no call ever asks. */
  permissions?: TurnPermissions;
  /** See AutoContinue; omitted means a reply without tool calls ends the turn. */
  autoContinue?: AutoContinue;
  /**
   * Fires when this process is shutting down (lib/shutdown.ts). The loop
   * then suspends the turn rather than finishing it — see the module doc.
   * Omitted, the turn only ever ends by finishing, canceling or crashing.
   */
  suspendSignal?: AbortSignal;
  /**
   * Called when the provider says the prompt did not fit the context window,
   * before anything has streamed: compacts the chat and returns the rebuilt
   * history and system prompt for one more try, or null when there was
   * nothing to fold (the turn then fails with the overflow). The turn's own
   * rows since the history was built are kept by the runner.
   */
  recoverFromContextOverflow?: () => Promise<{
    history: LlmMessage[];
    system: string;
    systemSections?: PromptSection[];
  } | null>;
  channel: TurnChannel;
  store: TurnStore;
  now?: () => number;
  limits?: Partial<TurnLimits>;
  /**
   * The turn's logger. Its messages name the person and the chat as
   * `{actor}` and `"{chat}"` (docs/logging.md), so the caller's logger
   * must always set `actor` and `chat`, with the turn's other ids beside
   * them. `level` defaults to 'warn'. 'debug' is for the tool-call
   * attempt/outcome trace — routine, not a warning, but real evidence of
   * what the chat actually did, kept for whoever turns the log level down
   * to answer "did it even try?" after the fact.
   */
  log?: (
    message: string,
    fields: Record<string, unknown>,
    level?: 'debug' | 'info' | 'warn' | 'error'
  ) => void;
}

/**
 * A step the turn takes before the model speaks — a code space's
 * clone — shown and kept exactly like a tool call the model made: a
 * tool_use block the runner writes, the pending state while it runs,
 * its result row, and a fresh assistant row for the reply after it.
 * The model sees the pair in its history like any other round.
 */
export interface PreludeStep {
  name: string;
  input: Record<string, unknown>;
  run: () => Promise<McpToolResult>;
}

export interface TurnInput {
  turnId: string;
  assistantMessage: { id: string; seq: number; createdAt: Date };
  system: string;
  /**
   * `system` in its parts, and whose each piece of user text is: what a
   * call's usage is broken down by (@renkei/agent-llm's usage-breakdown.ts).
   * Left out, the whole prompt counts as the platform's and all user text
   * as the person's.
   */
  systemSections?: PromptSection[];
  userText?: (text: string) => InputBucket;
  history: LlmMessage[];
  thinkingBudget: number | null;
  prelude?: PreludeStep[];
  /** Present when this is a resumed turn — see TurnResumeSeed. */
  resume?: TurnResumeSeed;
}

export function friendlyLlmError(kind: LlmErrorKind): string {
  switch (kind) {
    case 'auth':
      return "The organization's model key was rejected. An administrator can check it under Bot models.";
    case 'rate_limit':
      return 'The model provider is rate-limiting requests. Try again in a moment.';
    case 'overloaded':
      return 'The model provider is overloaded right now. Try again in a moment.';
    case 'invalid_request':
      return 'The model rejected the request. If this keeps happening with one model, try another.';
    case 'context_length':
      return "This conversation is too long for the model's context window, and there was not enough older history to fold. Start a new chat, or pick a model with a larger window.";
    case 'timeout':
      return 'The model took too long to answer.';
    case 'network':
      return 'The model provider could not be reached.';
    case 'aborted':
      return 'Stopped.';
    default:
      return 'The model provider returned an error.';
  }
}

export async function runChatTurn(deps: TurnRunnerDeps, input: TurnInput): Promise<TurnRunResult> {
  const limits: TurnLimits = { ...DEFAULT_TURN_LIMITS, ...deps.limits };
  const run = openTurnRun(deps, input, limits);

  announceAssistant(run);

  try {
    for (const step of input.prelude ?? []) {
      const stop = stopReason(run);
      if (stop) return await leave(run, stop);
      const use: LlmContentBlock = {
        type: 'tool_use',
        id: `prelude_${randomUUID()}`,
        name: step.name,
        input: step.input,
      };
      run.blocks = [use];
      emit(run, {
        type: 'block_start',
        messageId: run.assistant.id,
        index: 0,
        block: toChatBlock(use),
      });
      emit(run, {
        type: 'block_stop',
        messageId: run.assistant.id,
        index: 0,
        block: toChatBlock(use),
      });
      await flush(run, { status: 'complete', stopReason: 'tool_use', usage: null, error: null });
      emit(run, {
        type: 'message_end',
        messageId: run.assistant.id,
        status: 'complete',
        stopReason: 'tool_use',
        usage: null,
        error: null,
      });
      run.messages.push({ role: 'assistant', content: [use] });
      emit(run, {
        type: 'tool_call_start',
        messageId: run.assistant.id,
        toolUseId: use.id,
        name: use.name,
      });
      const stepStartedAt = run.now();
      let outcome: McpToolResult;
      try {
        const raced = await untilAborted(step.run(), run.signal);
        // The step's tool_use is on the row without a result: the resume
        // answers it as interrupted and runs the step again if it must.
        if (raced === ABORTED) return await leave(run, stopReason(run) ?? 'canceled');
        outcome = raced;
      } catch (error) {
        outcome = {
          content: [{ type: 'text', text: errorMessage(error) }],
          isError: true,
          meta: {},
        };
      }
      const text = textOfResult(outcome);
      await appendResultsRow(
        run,
        [
          {
            type: 'tool_result',
            toolUseId: use.id,
            content: clip(
              text || (outcome.isError ? 'The step failed.' : '(no output)'),
              run.limits.toolResultMaxChars
            ),
            ...(outcome.isError ? { isError: true } : {}),
            durationMs: run.now() - stepStartedAt,
          },
        ],
        []
      );
      await startNextAssistant(run);
    }

    for (;;) {
      const stop = stopReason(run);
      if (stop) return await leave(run, stop);
      const may = beforeCall(run.turn, run.now());
      if (!may.go) return await endTurn(run, may.status, may.error, may.status);
      dispatch(run, { type: 'callStarted' });

      const call = await callModel(run);
      if (call.kind === 'stopped') return await leave(run, call.reason);
      if (call.kind === 'out-of-time') {
        return await endTurn(run, 'interrupted', OUT_OF_TIME_ERROR, 'interrupted');
      }
      if (call.kind === 'failed') {
        return await endTurn(run, 'failed', friendlyLlmError(call.error), 'failed');
      }
      const { reply, toolUses, truncatedToolIds } = call;

      // What the reply leads to (turn-runner.model.ts): asked again for
      // having said nothing, nudged on in Auto mode, the turn finished, or
      // its tool calls run.
      dispatch(run, { type: 'replied', content: reply.content });
      if (run.turn.next === 'silent-retry') {
        run.log(
          'the model\'s reply in {actor}\'s chat "{chat}" only thought and said nothing; it was asked again ({count} of {max})',
          { count: run.turn.silentRetries, max: MAX_SILENT_RETRIES }
        );
        await appendNudgeRow(run, SILENT_REPLY_NUDGE);
        await startNextAssistant(run);
        continue;
      }
      if (run.turn.next === 'nudge' && run.deps.autoContinue) {
        run.log(
          'the model in {actor}\'s chat "{chat}" stopped in Auto mode with work handed off and the task not marked done; it was told to carry on ({count} of {max})',
          { count: run.turn.continues, max: run.deps.autoContinue.maxContinues },
          'info'
        );
        await appendNudgeRow(run, run.deps.autoContinue.nudge);
        await startNextAssistant(run);
        continue;
      }
      if (run.turn.next === 'complete') return await endTurn(run, 'completed', null, null);

      // A call to a tool the chat has enabled but did not offer this turn
      // is the model remembering it from a turn before, schema and all —
      // it gets the real schema from the next request on, so a retry after
      // a type mismatch is made against it rather than from memory again.
      for (const use of toolUses) {
        const discoverable = run.discoverableByName.get(use.name);
        if (discoverable) activate(run, discoverable);
      }

      const round = await runToolRound(run, toolUses, truncatedToolIds);
      if (round.kind === 'suspended') return await finalizeSuspended(run);
      if (round.kind === 'canceled') return await endTurn(run, 'canceled', null, null);
      await appendResultsRow(run, round.blocks, round.produced);
      if (round.endsTurn) return await endTurn(run, 'completed', null, null);
      await startNextAssistant(run);
    }
  } catch (error) {
    run.log(
      '{actor}\'s turn in chat "{chat}" crashed; the reply was marked failed: {error}',
      {
        error: errorMessage(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      'error'
    );
    const failure = 'Something went wrong while answering.';
    try {
      return await endTurn(run, 'failed', failure, 'failed');
    } catch (endError) {
      // The janitor marks the row once its heartbeat goes stale.
      run.log(
        '{actor}\'s turn in chat "{chat}" crashed and could not be marked failed; the janitor ends it once its heartbeat goes stale: {error}',
        {
          error: errorMessage(endError),
          stack: endError instanceof Error ? endError.stack : undefined,
        },
        'error'
      );
      clearInterval(run.timer);
      run.deps.channel.close();
      return { status: 'failed', error: failure, iterations: run.turn.iterations, ...run.totals };
    }
  }
}
