/**
 * One round of tool calls: the calls the model's reply asked for, asked
 * about where the person must allow them, run — reads side by side,
 * anything that acts alone and in order — and answered in the model's
 * order. What a round leads to is the loop's (turn-runner.ts); this says
 * only how it ended.
 */
import type { LlmCallModel } from '@renkei/agents/runs';
import type { LlmContentBlock, LlmUsage } from '@renkei/agent-llm';
import { isRecord } from '@renkei/guards';
import type { McpToolResult } from '@renkei/mcp-client';
import { endsTurn } from './local-tools';
import {
  ABORTED,
  activate,
  dispatch,
  emit,
  errorMessage,
  stopReason,
  untilAborted,
  type TurnRun,
} from './turn-run';
import type { ToolUse } from './turn-model-call';
import type { ArtifactFile } from './turn-runner';
import {
  atItsTurn,
  permissionBudgetMs,
  refusalBeforeRound,
  refusalOfAnswer,
  refusalText,
  type Refusal,
} from './turn-runner.model';
import {
  artifactsOfMeta,
  attachmentBlocksOfMeta,
  discoveredToolsOfMeta,
  textOfResult,
  toolGroups,
  toolResultBlock,
} from './turn-tool-results';
import type { PendingToolPermission, ToolPermissionDecision } from './views';

/** How a tool round ended. */
export type ToolRound =
  /**
   * Every call answered: the results (and any files the model gets to
   * see) for the next row, the files to keep, and whether a call asked
   * for the turn to end once they are written.
   */
  | { kind: 'done'; blocks: LlmContentBlock[]; produced: ArtifactFile[]; endsTurn: boolean }
  /** Shutdown: the calls stay on the row unanswered, for the resume. */
  | { kind: 'suspended' }
  /** Stop: whatever ran, ran; the calls stay without answers. */
  | { kind: 'canceled' };

type PermissionAnswer = ToolPermissionDecision | 'timeout' | 'canceled' | 'suspended';

/**
 * Calls that only read run side by side: a reply that searches knowledge
 * three ways is the common case, and each search is an embedding call, a
 * query and a live access check that none of the others waits on.
 * Anything that acts runs alone and in order, like the engine — its
 * effect may be what the next call reads. Results are assembled in the
 * model's order whatever order the calls finish in, and the attachment
 * budget is spent in that order too, so the transcript reads the same as
 * when they ran one by one.
 */
export async function runToolRound(
  run: TurnRun,
  toolUses: ToolUse[],
  truncatedToolIds: Set<string>
): Promise<ToolRound> {
  const results: LlmContentBlock[] = [];
  const attachments: LlmContentBlock[] = [];
  const produced: ArtifactFile[] = [];
  // Calls the person did not allow, or whose own arguments never finished
  // streaming: answered with a refusal, never run.
  const refused = new Map<string, Refusal>();
  // A call that suspends the chat (chat_task_wait, tasks/wake.ts): the
  // round's results are written, then the turn ends as a reply would.
  let endTurnAfterRound = false;
  for (const use of toolUses) {
    const refusal = refusalBeforeRound(run.turn, use.name, truncatedToolIds.has(use.id));
    if (refusal) refused.set(use.id, refusal);
  }
  const groups = toolGroups(
    toolUses,
    (use) => run.readOnlyTools.has(use.name),
    run.limits.toolConcurrency,
    (use) => run.concurrentTools.has(use.name)
  );
  for (const group of groups) {
    if (stopReason(run)) break;
    // A call that acts is alone in its group (toolGroups) unless it is one
    // of several concurrent ones (sub-agents), which are asked for one
    // after another — all before the group's calls are announced as
    // running, since a refused one never runs.
    let canceledWhileAsking = false;
    for (const use of group) {
      if (refused.has(use.id)) continue;
      const verdict = atItsTurn(run.turn, use.name);
      if (verdict === 'blocked') refused.set(use.id, 'blocked');
      if (verdict !== 'ask') continue;
      const answer = await askPermission(run, use);
      if (answer === 'suspended') return { kind: 'suspended' };
      if (answer === 'canceled') {
        canceledWhileAsking = true;
        break;
      }
      const refusal = refusalOfAnswer(answer);
      if (refusal) refused.set(use.id, refusal);
    }
    if (canceledWhileAsking || stopReason(run)) break;
    for (const use of group) {
      if (refused.has(use.id)) continue;
      emit(run, {
        type: 'tool_call_start',
        messageId: run.assistant.id,
        toolUseId: use.id,
        name: use.name,
      });
    }
    run.stage = `tool:${group.map((use) => use.name).join(',')}`;
    // Each call's own wall time, measured here rather than inside runTool
    // so a group's concurrent calls are timed apart: the round waits for
    // the slowest, and the line should say which. Shutdown or Stop
    // mid-round walks away from the calls in flight (see the end of the
    // round); either way the calls were told through the signal, and one
    // that ignores it runs on orphaned, as a timed-out one would. A round
    // that finished before the signal keeps its results.
    const outcomes = await untilAborted(
      Promise.all(
        group.map(async (use) => {
          const startedAt = run.now();
          const outcome = await runTool(run, use, refused.get(use.id));
          return { outcome, durationMs: run.now() - startedAt };
        })
      ),
      run.signal
    );
    if (outcomes === ABORTED) break;
    run.stage = null;
    for (const [index, use] of group.entries()) {
      const { outcome, durationMs } = outcomes[index];
      dispatch(run, { type: 'toolFinished', name: use.name, isError: outcome.isError === true });
      const wasRefused = refused.has(use.id);
      if (!wasRefused && endsTurn(outcome)) endTurnAfterRound = true;
      results.push(
        toolResultBlock(
          {
            toolUseId: use.id,
            name: use.name,
            outcome,
            uiResourceUri: run.widgetResourceUris.get(use.name),
            durationMs: wasRefused ? null : durationMs,
          },
          run.limits.toolResultMaxChars
        )
      );
      attachments.push(...attachmentBlocksOfMeta(outcome.meta, run.attachmentBudget, run.limits));
      produced.push(...artifactsOfMeta(outcome.meta, use.name, run.turn.iterations));
      for (const discovered of discoveredToolsOfMeta(outcome.meta)) activate(run, discovered);
    }
  }
  // Shutdown walks away from the round with the tool_use blocks on the row
  // and no results: the resume answers them as interrupted. Stop ends the
  // turn: whatever ran, ran; the transcript keeps the calls without
  // answers and the history builder drops the dangling tool_use next time.
  const stop = stopReason(run);
  if (stop) return { kind: stop };
  return {
    kind: 'done',
    blocks: [...results, ...attachments],
    produced,
    endsTurn: endTurnAfterRound,
  };
}

/**
 * One call, run or refused. A refused call answers at once with why; one
 * that throws or times out answers as failed. Never throws.
 */
async function runTool(
  run: TurnRun,
  use: ToolUse,
  refusal: Refusal | undefined
): Promise<McpToolResult> {
  if (refusal) {
    run.log(
      '{tool} was not run in {actor}\'s chat "{chat}" ({reason}); the model was told why',
      { tool: use.name, toolUseId: use.id, reason: refusal },
      'debug'
    );
    return {
      content: [{ type: 'text', text: refusalText(run.turn, refusal, use.name) }],
      isError: true,
      meta: {},
    };
  }
  // A record that the call actually happened, whatever comes of it — the
  // transcript alone cannot answer "did it even try?" once a reply is
  // interrupted or its stored blocks lose the arguments (see the
  // LlmContentBlock.partialJson doc); this always can, at the cost of
  // turning the chat's own log level down to see it.
  run.log(
    'the model called {tool} in {actor}\'s chat "{chat}"',
    {
      tool: use.name,
      toolUseId: use.id,
      local: run.deps.localTools.has(use.name),
      input: JSON.stringify(use.input ?? {}),
    },
    'debug'
  );
  const logOutcome = (outcome: McpToolResult) => {
    // An MCP tool's error is logged where it ran (usage-tracking.ts); a
    // local tool's has no other line.
    const localError = outcome.isError === true && run.deps.localTools.has(use.name);
    run.log(
      localError
        ? '{tool} failed in {actor}\'s chat "{chat}"; the model was told: {result}'
        : '{tool} answered in {actor}\'s chat "{chat}"',
      {
        tool: use.name,
        toolUseId: use.id,
        isError: outcome.isError === true,
        result: localError ? textOfResult(outcome).slice(0, 300) : textOfResult(outcome),
      },
      localError ? 'warn' : 'debug'
    );
    return outcome;
  };
  try {
    if (run.deps.localTools.has(use.name)) {
      // Unlike an MCP call, a local tool has no AbortSignal of its own — it
      // is an in-process await with nothing to cancel it. Race it against a
      // budget so a local tool that never settles can't hold the turn (and
      // its heartbeat) open forever; the orphaned call keeps running, but
      // the loop moves on. Most tools share the turn's own default; one
      // that runs a bounded loop of its own (a sub-agent) declares a longer
      // budget so this race does not fire — and orphan it — while it is
      // still legitimately working.
      const recordUsage = run.deps.localContext.recordUsage;
      return logOutcome(
        await raceTimeout(
          run.deps.localTools.run(use.name, use.input, {
            ...run.deps.localContext,
            toolUseId: use.id,
            signal: run.signal,
            // A sub-agent (code_delegate) spends its own model calls through
            // this sink rather than the loop, so its usage never reaches
            // `totals` on its own — fold it in here, once, so the turn's
            // outcome (and chat_turns) count what delegation actually cost.
            recordUsage: recordUsage
              ? async (usage: LlmUsage, model?: LlmCallModel | null) => {
                  run.totals.inputTokens += usage.inputTokens;
                  run.totals.outputTokens += usage.outputTokens;
                  await recordUsage(usage, model);
                }
              : undefined,
          }),
          use.name,
          run.deps.localTools.timeoutMsFor(use.name) ?? run.limits.toolTimeoutMs
        )
      );
    }
    if (run.deps.mcp) {
      return logOutcome(
        await run.deps.mcp.callTool(
          use.name,
          argsOf(use.input),
          run.limits.toolTimeoutMs,
          run.signal
        )
      );
    }
    return logOutcome({
      content: [{ type: 'text', text: `The tool ${use.name} is not available in this chat.` }],
      isError: true,
      meta: {},
    });
  } catch (error) {
    run.log(
      '{tool} could not be run in {actor}\'s chat "{chat}"; the model was told it failed: {error}',
      { tool: use.name, error: errorMessage(error) }
    );
    return {
      content: [
        {
          type: 'text',
          text:
            error instanceof LocalToolTimeout
              ? localToolTimedOutResult(error.tool, error.ms)
              : 'The tool could not be reached.',
        },
      ],
      isError: true,
      meta: {},
    };
  }
}

/**
 * Park the turn behind one call and wait for the answer. Resolves with
 * the person's decision, 'timeout' when the turn's wait budget runs out
 * first, or 'canceled' when Stop arrives meanwhile (the caller then
 * ends the turn the way any cancel between calls does). The wall clock
 * is paused for exactly the time waited.
 */
async function askPermission(run: TurnRun, use: ToolUse): Promise<PermissionAnswer> {
  const ask: PendingToolPermission = {
    toolUseId: use.id,
    messageId: run.assistant.id,
    name: use.name,
    requestedAt: new Date(run.now()).toISOString(),
    ...(run.locked.has(use.name) ? { locked: true } : {}),
  };
  run.stage = `permission:${use.name}`;
  await run.deps.store.requestToolPermission({ ...ask, input: use.input });
  emit(run, { type: 'tool_permission_request', turnId: run.input.turnId, permission: ask });
  const startedAt = run.now();
  const budget = permissionBudgetMs(run.turn);
  const answer = await new Promise<PermissionAnswer>((resolve) => {
    let settled = false;
    let cleanup = () => {};
    const finish = (decision: ToolPermissionDecision | 'timeout' | 'canceled' | 'suspended') => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(decision);
    };
    const unsubscribe = run.deps.channel.onToolPermission((answered) => {
      if (answered.toolUseId === use.id) finish(answered.decision);
    });
    const timer = setTimeout(() => finish('timeout'), budget);
    const poll = setInterval(() => {
      void run.deps.store
        .readToolPermission(use.id)
        .then((decision) => {
          if (decision) finish(decision);
        })
        .catch(() => {
          // A failed read is retried on the next tick; the channel
          // and the clock still end the wait.
        });
    }, run.limits.permissionPollMs);
    const onStop = () => finish(stopReason(run) ?? 'canceled');
    cleanup = () => {
      unsubscribe();
      clearTimeout(timer);
      clearInterval(poll);
      run.signal.removeEventListener('abort', onStop);
    };
    // Registered last: a stop already under way ends the wait at once.
    if (run.signal.aborted) onStop();
    else run.signal.addEventListener('abort', onStop, { once: true });
  });
  const waitedMs = run.now() - startedAt;
  run.stage = null;
  // Suspended: the ask stays on the row as it is — the resume answers
  // the call as interrupted and clears it — and nothing is announced.
  if (answer === 'suspended') return answer;
  dispatch(run, { type: 'permissionAnswered', name: use.name, answer, waitedMs });
  try {
    await run.deps.store.clearToolPermission();
  } catch (error) {
    run.log(
      'the answered ask in {actor}\'s chat "{chat}" was not cleared from the turn; a reload may still show it until the turn ends: {error}',
      { error: errorMessage(error) }
    );
  }
  if (answer !== 'canceled') {
    emit(run, {
      type: 'tool_permission_decided',
      turnId: run.input.turnId,
      toolUseId: use.id,
      decision: answer,
    });
  }
  return answer;
}

/** The runner gave up waiting on a local tool — see raceTimeout. */
class LocalToolTimeout extends Error {
  constructor(
    public readonly tool: string,
    public readonly ms: number
  ) {
    super(`local tool ${tool} timed out after ${ms}ms`);
  }
}

/** What the model is told when the runner stopped waiting on a call. */
export function localToolTimedOutResult(tool: string, ms: number): string {
  return `${tool} did not answer within ${Math.round(ms / 1000)}s and the reply stopped waiting for it; whatever it was doing may still be running or may have finished unseen. Check the result before repeating the call, and for a long command pass a timeoutSeconds that covers it.`;
}

/**
 * Bounds a promise that has no cancellation of its own (a local tool's
 * `execute`, unlike an MCP call, carries no AbortSignal). The loser keeps
 * running orphaned in the background — nothing here can stop it — but the
 * turn is no longer held hostage to it, and the rejection is a real error
 * the caller's own catch logs, not a heartbeat that quietly outlives it.
 */
function raceTimeout<T>(promise: Promise<T>, tool: string, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new LocalToolTimeout(tool, ms)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function argsOf(input: unknown): Record<string, unknown> {
  return isRecord(input) ? { ...input } : {};
}
