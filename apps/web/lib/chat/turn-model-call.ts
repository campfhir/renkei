/**
 * One model call of a chat turn: the request (fitted to the model's
 * window), the stream drawn as it arrives, the retries on a fresh
 * connection or after folding an overflowing history, and the reply saved
 * once it lands. What the turn does next is the loop's (turn-runner.ts):
 * this says only how the call ended.
 */
import {
  breakdownOf,
  splitSections,
  contextWindowOfLlm,
  fitMessages,
  maskCredentialHeaders,
  streamOrComplete,
  transcriptBudgetChars,
  wireRequestCauseOf,
  type LlmContentBlock,
  type LlmErrorKind,
  type LlmMessage,
  type LlmResponse,
  type LlmStreamEvent,
} from '@renkei/agent-llm';
import { secure } from '@/lib/logger';
import { referenceDiscoveries } from './tool-discovery';
import { mirrorEvent, truncatedToolIds, viewEventOf } from './turn-stream';
import {
  afterModelError,
  endingAfterFailedCall,
  MAX_MODEL_CALL_RETRIES,
  modelCallTimeout,
} from './turn-runner.model';
import { dispatch, emit, flush, stopReason, type TurnRun } from './turn-run';
import { toChatBlock, type MessageTiming } from './views';

export type ToolUse = Extract<LlmContentBlock, { type: 'tool_use' }>;

/** How a model call ended. */
export type ModelCall =
  /** The reply is saved, drawn and on the transcript. */
  | { kind: 'replied'; reply: LlmResponse; toolUses: ToolUse[]; truncatedToolIds: Set<string> }
  /** Stop or shutdown cut the call short; the row stays as it streamed. */
  | { kind: 'stopped'; reason: 'suspended' | 'canceled' }
  /** The turn's own time ran out while the model was answering. */
  | { kind: 'out-of-time' }
  /** The provider could not answer, after the retries it was owed. */
  | { kind: 'failed'; error: LlmErrorKind };

export async function callModel(run: TurnRun): Promise<ModelCall> {
  // When the first block opened: the wait before it is the
  // prefill-and-thinking pause the person sat through, kept on the row
  // apart from the call's whole duration.
  let firstTokenAt: number | null = null;
  const onEvent = (event: LlmStreamEvent) => {
    if (event.type === 'block_start' && firstTokenAt === null) firstTokenAt = run.now();
    run.blocks = mirrorEvent(run.blocks, event);
    const shown = viewEventOf(run.assistant.id, event);
    if (shown) emit(run, shown);
    run.dirty = true;
  };

  run.stage = 'model';
  const callStartedAt = run.now();
  // Counted apart from context recoveries: a fold and a fresh connection
  // answer different failures, and one must not spend the other's budget.
  let networkRetries = 0;
  let result: Awaited<ReturnType<typeof streamOrComplete>>;
  // Whether the call's timeout was the turn's own time left — see
  // modelCallTimeout — read again for every attempt.
  let budgetBound: boolean;
  // The request as it went out, for the usage breakdown of the reply.
  let sent: { system: string; systemTail?: string; messages: LlmMessage[] };
  for (;;) {
    const timeout = modelCallTimeout(run.turn, run.now());
    budgetBound = timeout.budgetBound;
    // In its parts, the prompt goes out as what holds and then what
    // changes, so the provider's cache of the first survives the second.
    sent = {
      ...(run.systemSections ? splitSections(run.systemSections) : { system: run.system }),
      messages: fittedMessages(run),
    };
    // Stop and shutdown abort the call through the turn's own signal;
    // which of the two it was is read off stopReason once it has failed.
    result = await streamOrComplete(
      run.deps.llm.provider,
      {
        system: sent.system,
        ...(sent.systemTail ? { systemTail: sent.systemTail } : {}),
        messages: sent.messages,
        tools: run.requestTools,
        ...(run.requestTools.length > 0 ? { toolChoice: 'auto' as const } : {}),
        maxTokens: run.deps.llm.maxOutputTokens,
        ...(run.deps.llm.temperature !== undefined
          ? { temperature: run.deps.llm.temperature }
          : {}),
        ...(run.input.thinkingBudget
          ? { thinking: { budgetTokens: run.input.thinkingBudget } }
          : {}),
        promptCache: true,
        timeoutMs: timeout.ms,
      },
      { onEvent, signal: run.signal }
    );
    if (result.ok) break;
    const recover = run.deps.recoverFromContextOverflow;
    const next = afterModelError(run.turn, {
      kind: result.err.type,
      stopped: stopReason(run) !== null,
      // blocks is still whatever startNextAssistant left it as unless
      // something of this attempt reached the channel.
      streamed: run.blocks.length > 0,
      canRecoverContext: recover !== undefined,
      networkRetries,
    });
    if (next === 'give-up') break;
    if (next === 'recover-context') {
      // The history outgrew the model's window (a model with no recorded
      // window, or an estimate that ran short): fold the older part and
      // ask again rather than failing the person's turn.
      dispatch(run, { type: 'contextRecoveryStarted' });
      const recovered = await recover?.();
      // Nothing worth folding: the overflow stands.
      if (!recovered) break;
      run.messages.splice(0, run.historyLength, ...recovered.history);
      run.historyLength = recovered.history.length;
      run.system = recovered.system;
      run.systemSections = recovered.systemSections ?? null;
      run.log(
        '{actor}\'s chat "{chat}" outgrew the model\'s context window; its older messages were folded and the model asked again',
        {},
        'info'
      );
      continue;
    }
    // One more try on a fresh connection before this counts as a real
    // failure (MAX_MODEL_CALL_RETRIES says why).
    networkRetries += 1;
    run.log(
      'the model call for {actor}\'s chat "{chat}" failed ({kind}) before any output; trying again on a fresh connection ({attempt} of {max}): {error}',
      {
        attempt: networkRetries,
        max: MAX_MODEL_CALL_RETRIES,
        kind: result.err.type,
        error: result.err.message ?? '',
      }
    );
  }
  run.stage = null;
  // A retry on a fresh connection counts too: this is what the person
  // waited for the reply, not what the provider took once reached.
  const timing: MessageTiming = {
    durationMs: run.now() - callStartedAt,
    firstTokenMs: firstTokenAt === null ? null : firstTokenAt - callStartedAt,
  };

  if (!result.ok) {
    // A call cut short by shutdown: the half-streamed row stays as it is;
    // the resume resets it and asks the model again.
    const stop = stopReason(run);
    if (stop || result.err.type === 'aborted')
      return { kind: 'stopped', reason: stop ?? 'canceled' };
    if (endingAfterFailedCall(result.err.type, budgetBound) === 'interrupted') {
      run.log(
        'the model was still answering {actor} in chat "{chat}" when the turn ran out of time; the reply was stopped there',
        { kind: result.err.type }
      );
      return { kind: 'out-of-time' };
    }
    const cause = wireRequestCauseOf(result.err.cause);
    run.log(
      'the model could not answer {actor} in chat "{chat}" ({kind}); the reply failed: {error}',
      {
        kind: result.err.type,
        error: result.err.message ?? '',
        // Plain text, unclipped — see wireRequestCauseOf's doc: no
        // credential lives in the URL or body, and the logging pipeline
        // already handles an oversized value. `headers` alone is masked,
        // since it's the one part of this that does carry one
        // (authorization / api-key).
        ...(cause
          ? {
              url: cause.url,
              headers: maskCredentialHeaders(cause.headers, secure),
              request: JSON.stringify(cause.request),
            }
          : {}),
      },
      'error'
    );
    return { kind: 'failed', error: result.err.type };
  }

  const reply = result.val;
  reply.usage.breakdown = breakdownOf({ ...sent, tools: run.requestTools }, reply, {
    ...(run.systemSections ? { sections: run.systemSections } : {}),
    ...(run.input.userText ? { userText: run.input.userText } : {}),
  });
  run.totals.inputTokens += reply.usage.inputTokens;
  run.totals.outputTokens += reply.usage.outputTokens;
  await run.deps.store.recordUsage(reply.usage, undefined, timing.durationMs);
  // Read off the streamed blocks before the assembled reply replaces them:
  // only they kept the raw text each tool call's arguments arrived as.
  const truncated = truncatedToolIds(run.blocks, reply.content);
  // The assembled reply is canonical: tool input parsed, nothing the
  // stream might have missed.
  run.blocks = reply.content;
  reply.content.forEach((block, index) => {
    emit(run, {
      type: 'block_stop',
      messageId: run.assistant.id,
      index,
      ...(block.type === 'tool_use' ? { block: toChatBlock(block) } : {}),
    });
  });
  const ending = {
    status: 'complete',
    stopReason: reply.stopReason,
    usage: reply.usage,
    timing,
    error: null,
  } as const;
  await flush(run, ending);
  emit(run, { type: 'message_end', messageId: run.assistant.id, ...ending });
  run.messages.push({ role: 'assistant', content: reply.content });

  const toolUses = reply.content.filter((block): block is ToolUse => block.type === 'tool_use');
  return { kind: 'replied', reply, toolUses, truncatedToolIds: truncated };
}

/**
 * The transcript as sent. One turn can outgrow the model on its own — a
 * dozen long reads in a row — and the chat's compaction only folds between
 * turns, so what is sent is fitted to the model's window (again after an
 * overflow recovery swaps the history in); what is kept is untouched.
 */
function fittedMessages(run: TurnRun) {
  return fitMessages(
    run.deferredTools ? referenceDiscoveries(run.messages, run.deferredTools) : run.messages,
    transcriptBudgetChars({
      contextWindowTokens: contextWindowOfLlm(run.deps.llm),
      maxOutputTokens: run.deps.llm.maxOutputTokens + (run.input.thinkingBudget ?? 0),
      fixedChars: run.system.length + JSON.stringify(run.activeTools).length,
    })
  ).messages;
}
