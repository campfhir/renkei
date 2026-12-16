/**
 * why: the point of delegating is what stays out of the chat. The sub-agent's
 * reads, searches and runs are its own conversation, never the
 * orchestrator's, so the chat's context holds the report and not the hundred
 * results behind it.
 *
 * invariant: each delegating tool decides what the sub-agent may call.
 * `code_delegate` (lib/code/delegate.ts) gives the checkout's tools, minus
 * pushing and delegating; `chat_delegate` (chat-delegate.ts) the chat's
 * reading tools, and nothing that changes or sends anything.
 *
 * invariant: on the model the orchestrator picked from the org's roster or on
 * the turn's own, a sub-agent's calls are counted against the turn's usage,
 * stamped in the ledger with the model that actually answered.
 */

import { watchSubagentStop } from './subagent-stops';
import {
  resolveAgentLlm,
  streamOrComplete,
  type LlmContentBlock,
  type LlmErrorKind,
  type LlmMessage,
  type LlmToolDef,
  type ResolveLlmError,
  type ResolvedLlm,
} from '@renkei/agent-llm';
import type { LlmCallModel } from '@renkei/agents/runs';
import type { McpToolResult } from '@renkei/mcp-client';
import { checkTokenLimit, tokenLimitMessage } from '@renkei/settings';
import { clipOutput } from '@renkei/connector-sandbox';
import type { Result } from '@campfhir/safe-functions/types';
import { errorResult, textResult, type LocalToolContext } from './local-tools';
import { friendlyLlmError, textOfResult } from './turn-runner';

const RESULT_MAX_CHARS = 30_000;
/** invariant: time left on the wall clock at which the next step is the wrap-up. */
const WRAP_UP_HEADROOM_MS = 60_000;
const REPORT_MAX_CHARS = 20_000;
export const SUBAGENT_TASK_MAX_CHARS = 20_000;
export const SUBAGENT_INSTRUCTIONS_MAX_CHARS = 20_000;

/**
 * why: only transport and provider hiccups, which the next attempt often
 * clears on its own. `auth` and `invalid_request` describe the request or
 * credentials, not the moment, so retrying changes nothing; `aborted` is the
 * caller's own decision, never a fault to retry.
 */
const RETRYABLE_LLM_ERRORS = new Set<LlmErrorKind>([
  'network',
  'timeout',
  'rate_limit',
  'overloaded',
  'provider_error',
]);
const MODEL_CALL_MAX_ATTEMPTS = 5;
/**
 * why: backoff doubles from here; a provider saying "slow down" needs longer
 * than a dropped connection.
 */
const MODEL_CALL_RETRY_DELAY_MS = 2_000;
const MODEL_CALL_BUSY_RETRY_DELAY_MS = 5_000;
const MODEL_CALL_RETRY_DELAY_CAP_MS = 30_000;
const ERROR_DETAIL_MAX_CHARS = 300;

/** invariant: `attempt` is 1-based. */
export function retryDelayMs(kind: LlmErrorKind, attempt: number): number {
  const base =
    kind === 'rate_limit' || kind === 'overloaded'
      ? MODEL_CALL_BUSY_RETRY_DELAY_MS
      : MODEL_CALL_RETRY_DELAY_MS;
  const delay = Math.min(MODEL_CALL_RETRY_DELAY_CAP_MS, base * 2 ** (attempt - 1));
  return Math.round(delay * (0.9 + Math.random() * 0.2));
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

export function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export interface SubagentModelChoice {
  id: string;
  label: string;
  provider: string;
  model: string;
  isDefault: boolean;
}

export type ResolveSubagentLlm = (
  modelConfigId: string
) => Promise<Result<ResolvedLlm, ResolveLlmError>>;

export const resolveSubagentLlm: ResolveSubagentLlm = (modelConfigId) =>
  resolveAgentLlm(modelConfigId);

export function subagentModelOf(llm: ResolvedLlm): LlmCallModel {
  return { provider: llm.providerName, model: llm.model, llmModelId: llm.modelConfigId };
}

export function matchSubagentModel(
  models: SubagentModelChoice[],
  wanted: string
): SubagentModelChoice | null {
  const needle = wanted.trim();
  if (!needle) return null;
  const lower = needle.toLowerCase();
  return (
    models.find((choice) => choice.id === needle) ??
    models.find((choice) => choice.label.toLowerCase() === lower) ??
    models.find((choice) => choice.model.toLowerCase() === lower) ??
    null
  );
}

export function describeModels(models: SubagentModelChoice[]): string {
  return models
    .map(
      (choice) =>
        `"${choice.label}" (${choice.provider} ${choice.model}${choice.isDefault ? ', the org default' : ''})`
    )
    .join('; ');
}

export function modelChoiceDescription(models: SubagentModelChoice[]): string {
  return models.length > 0
    ? ' A helper bot need not run on the model answering this chat: pick one per task with ' +
        '`model` — a fast, cheap model for a search or a mechanical edit, the strongest for a ' +
        'change that takes judgement; leave it out to use this chat’s own model. Available: ' +
        `${describeModels(models)}.`
    : '';
}

export function modelArgumentSchema(models: SubagentModelChoice[]): Record<string, unknown> {
  return models.length > 0
    ? {
        model: {
          type: 'string',
          maxLength: 200,
          description:
            'The model the helper bot runs on, by its label: one of ' +
            `${models.map((choice) => `"${choice.label}"`).join(', ')}. ` +
            'Omit to use the model answering this chat.',
        },
      }
    : {};
}

function friendlyResolveError(kind: ResolveLlmError): string {
  switch (kind) {
    case 'NO_MODEL':
      return 'it is no longer enabled';
    case 'UNSUPPORTED_PROVIDER':
      return 'its provider has no adapter';
    case 'CONFIG_ERROR':
      return 'its configuration is incomplete';
    case 'DB_ERROR':
      return 'the database could not be read';
  }
}

/**
 * why: a name that matches nothing offered is refused with the roster rather
 * than quietly run on the default. The orchestrator chose for a reason and
 * should know.
 */
export async function pickSubagentLlm(
  context: LocalToolContext,
  wanted: string,
  models: SubagentModelChoice[],
  resolve: ResolveSubagentLlm = resolveSubagentLlm
): Promise<{ ok: true; llm: ResolvedLlm } | { ok: false; error: McpToolResult }> {
  const turnLlm = context.llm;
  if (!turnLlm) {
    return { ok: false, error: errorResult('Helper bots are not available in this chat.') };
  }
  if (!wanted) return { ok: true, llm: turnLlm };
  const choice = matchSubagentModel(models, wanted);
  if (!choice) {
    return {
      ok: false,
      error: errorResult(
        models.length > 0
          ? `No model called "${wanted}" is available to a helper bot. Choose one of: ` +
              `${models.map((entry) => `"${entry.label}"`).join(', ')} — or leave model out.`
          : 'Helper bots run on this chat’s own model here; leave model out.'
      ),
    };
  }
  if (choice.id === turnLlm.modelConfigId) return { ok: true, llm: turnLlm };
  // why: the turn's own model was checked against the person's token limits
  // when the turn started; a different model picked here has its own limit,
  // and is held to it before any of its tokens are spent.
  const block = context.subject ? await checkTokenLimit(context.subject, choice.id) : null;
  if (block) {
    return {
      ok: false,
      error: errorResult(
        `${tokenLimitMessage(block, { modelLabel: choice.label })} ` +
          'Leave model out to use this chat’s own model.'
      ),
    };
  }
  const resolved = await resolve(choice.id);
  // why: resolveAgentLlm falls back to the org default when the row no longer
  // resolves; that is not what was asked for, so say so.
  if (!resolved.ok || resolved.val.modelConfigId !== choice.id) {
    return {
      ok: false,
      error: errorResult(
        `The model "${choice.label}" cannot be used right now` +
          (resolved.ok ? '' : ` (${friendlyResolveError(resolved.err.type)})`) +
          '. Choose another, or leave model out to use this chat’s own model.'
      ),
    };
  }
  return { ok: true, llm: resolved.val };
}

export interface SubagentTools {
  /** invariant: read before each model call; the list may grow as the run discovers tools. */
  defs(): LlmToolDef[];
  run(name: string, input: unknown, toolUseId: string): Promise<McpToolResult>;
}

export interface SubagentRun {
  llm: ResolvedLlm;
  system: string;
  task: string;
  instructions: string | null;
  readOnly: boolean;
  maxSteps: number;
  wallClockMs: number;
  tools: SubagentTools;

  taskId?: string | null;
  /** invariant: the call answers at once and the run works on behind the chat. */
  background?: boolean;

  context: LocalToolContext;
}

export async function runSubagent(run: SubagentRun): Promise<McpToolResult> {
  const controller = new AbortController();
  // why: Stop on this one sub-agent (subagent-stops.ts) reaches it through
  // this controller.
  const unwatch =
    run.context.chatId && run.context.toolUseId
      ? watchSubagentStop(run.context.chatId, run.context.toolUseId, controller)
      : () => {};
  // invariant: what the loop set going is stopped at its end, however it
  // ends.
  const cleanup: (() => void)[] = [unwatch];
  try {
    return await subagentLoop(run, controller, cleanup);
  } finally {
    for (const stop of cleanup) stop();
  }
}

/**
 * why: a run of a process that died stops being touched, which is how the
 * sweep on the others tells it from one still at work (subagent-recovery.ts).
 */
export const SUBAGENT_HEARTBEAT_MS = 20_000;

async function subagentLoop(
  run: SubagentRun,
  controller: AbortController,
  cleanup: (() => void)[]
): Promise<McpToolResult> {
  const { llm, tools, context } = run;
  const model = subagentModelOf(llm);
  // why: the transcript kept for a person carries how long each model call
  // took beside the message it produced (subagent-runs.ts reads it back). The
  // provider adapters pick role and content off a message and never see the
  // extra field.
  const messages: (LlmMessage & { durationMs?: number })[] = [
    { role: 'user', content: [{ type: 'text', text: run.task }] },
  ];
  const deadline = Date.now() + run.wallClockMs;
  // why: the turn's Stop (or the process's shutdown) ends the sub-agent too.
  // Its model call in flight is aborted here, and its tools see the same
  // signal through the context they run with.
  if (context.signal?.aborted) controller.abort();
  else context.signal?.addEventListener('abort', () => controller.abort(), { once: true });
  const calls: string[] = [];
  let lastText = '';

  const recorder = context.subagents ?? null;
  const runId =
    recorder && context.toolUseId
      ? await recorder.start({
          toolUseId: context.toolUseId,
          task: run.task,
          instructions: run.instructions,
          readOnly: run.readOnly,
          maxSteps: run.maxSteps,
          model,
          taskId: run.taskId ?? null,
          background: run.background === true,
        })
      : null;
  // why: a model call or a command can take minutes; the row must not look
  // abandoned meanwhile. The heartbeat writes the counts as they stand, no
  // tokens added.
  let stepsDone = 0;
  let closed = false;
  if (recorder && runId) {
    const beat = setInterval(() => {
      if (closed) return;
      void recorder
        .progress(runId, {
          steps: stepsDone,
          toolCalls: calls.length,
          lastTool: calls[calls.length - 1] ?? null,
          usage: { inputTokens: 0, outputTokens: 0 },
        })
        .catch(() => {});
    }, SUBAGENT_HEARTBEAT_MS);
    beat.unref?.();
    cleanup.push(() => clearInterval(beat));
  }
  const close = async (
    status: 'completed' | 'failed' | 'interrupted',
    outcome: string,
    error: string | null,
    steps: number
  ) => {
    closed = true;
    if (recorder && runId) {
      await recorder.finish(runId, {
        status,
        transcript: messages,
        report: status === 'completed' ? outcome : null,
        error,
        steps,
        toolCalls: calls.length,
      });
    }
    return status === 'completed' ? textResult(outcome) : errorResult(outcome);
  };

  // why: the last step is the report. No tools are offered, so the model can
  // only answer; it is told so on the step before, as the results come back.
  let wrapUp = false;
  const callModel = () => {
    const defs = wrapUp ? [] : tools.defs();
    return streamOrComplete(
      llm.provider,
      {
        system: run.system,
        messages,
        tools: defs,
        ...(defs.length > 0 ? { toolChoice: 'auto' as const } : {}),
        maxTokens: llm.maxOutputTokens,
        ...(llm.temperature !== undefined ? { temperature: llm.temperature } : {}),
        promptCache: true,
        timeoutMs: 300_000,
      },
      { onEvent: () => {}, signal: controller.signal }
    );
  };

  for (let step = 1; step <= run.maxSteps; step += 1) {
    // why: asked to stop from outside (the person's Stop on this run, or its
    // turn ending under it), the row says so before the signal may.
    const asked = recorder && runId ? ((await recorder.stopped?.(runId)) ?? null) : null;
    if (asked !== null) controller.abort();
    if (controller.signal.aborted) {
      return asked !== null
        ? close('interrupted', `The helper bot was stopped: ${asked}.`, asked, step - 1)
        : close('failed', 'The helper bot was stopped.', 'stopped', step - 1);
    }
    if (Date.now() > deadline) {
      const text = report('stopped: out of time', lastText, calls, step - 1);
      return close('completed', text, 'out of time', step - 1);
    }
    // why: nothing here has shown the person anything yet (onEvent above is a
    // no-op; a sub-agent's deltas never reach the thread), so retrying a
    // step's model call from scratch is exactly as safe as trying once. Only
    // a kind that describes the moment, not the request or the credentials,
    // is worth another attempt.
    const callStartedAt = Date.now();
    let result = await callModel();
    let attempts = 1;
    for (
      let attempt = 1;
      !result.ok &&
      attempt < MODEL_CALL_MAX_ATTEMPTS &&
      RETRYABLE_LLM_ERRORS.has(result.err.type) &&
      Date.now() < deadline &&
      !controller.signal.aborted;
      attempt += 1
    ) {
      attempts = attempt + 1;
      await sleep(retryDelayMs(result.err.type, attempt), controller.signal);
      if (controller.signal.aborted) break;
      result = await callModel();
    }
    // invariant: retries included; this is what the orchestrator waited for
    // this step.
    const callMs = Date.now() - callStartedAt;
    if (!result.ok && controller.signal.aborted) {
      const asked = recorder && runId ? ((await recorder.stopped?.(runId)) ?? null) : null;
      return asked !== null
        ? close('interrupted', `The helper bot was stopped: ${asked}.`, asked, step - 1)
        : close('failed', 'The helper bot was stopped.', 'stopped', step - 1);
    }
    if (!result.ok) {
      const reason = failureReason(result.err, attempts);
      const failure =
        `The helper bot's model call failed: ${reason}` +
        (lastText ? `\n\nIts last message:\n${lastText}` : '');
      return close('failed', failure, reason, step - 1);
    }
    const reply = result.val;
    if (context.recordUsage) await context.recordUsage(reply.usage, model, callMs);
    messages.push({ role: 'assistant', content: reply.content, durationMs: callMs });
    const text = reply.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('\n')
      .trim();
    if (text) lastText = text;
    const uses = reply.content.filter(
      (block): block is Extract<LlmContentBlock, { type: 'tool_use' }> => block.type === 'tool_use'
    );
    if (reply.stopReason !== 'tool_use' || uses.length === 0 || wrapUp) {
      if (recorder && runId) {
        await recorder.progress(runId, {
          steps: step,
          toolCalls: calls.length,
          lastTool: null,
          usage: reply.usage,
        });
      }
      return close('completed', report('done', lastText, calls, step), null, step);
    }
    for (const use of uses) calls.push(use.name);
    stepsDone = step;
    if (recorder && runId) {
      await recorder.progress(runId, {
        steps: step,
        toolCalls: calls.length,
        lastTool: uses[uses.length - 1]?.name ?? null,
        usage: reply.usage,
      });
    }
    const results: LlmContentBlock[] = [];
    for (const use of uses) {
      const toolStartedAt = Date.now();
      // why: a tool that throws is that call's failure, not the run's. The
      // model reads the error and carries on, and the run still closes with
      // its transcript rather than being left marked running.
      const outcome = await tools
        .run(use.name, use.input, use.id)
        .catch((error: unknown): McpToolResult =>
          errorResult(
            `The tool ${use.name} failed: ${error instanceof Error ? error.message : String(error)}`
          )
        );
      const outText = textOfResult(outcome);
      results.push({
        type: 'tool_result',
        toolUseId: use.id,
        content: clipOutput(
          outText || (outcome.isError ? 'The tool failed.' : '(no output)'),
          RESULT_MAX_CHARS
        ).text,
        ...(outcome.isError ? { isError: true } : {}),
        durationMs: Date.now() - toolStartedAt,
      });
    }
    if (step === run.maxSteps - 1 || Date.now() + WRAP_UP_HEADROOM_MS > deadline) {
      wrapUp = true;
      results.push({
        type: 'text',
        text: 'Stop here: your steps are spent and no further tool call will be made. Reply now with your report, as plain text, from what you have — including what you did not get to.',
      });
    }
    messages.push({ role: 'user', content: results });
  }
  return close(
    'completed',
    report(`stopped after ${run.maxSteps} steps (maxSteps)`, lastText, calls, run.maxSteps),
    `stopped after ${run.maxSteps} steps`,
    run.maxSteps
  );
}

/** Why a model call gave up: the kind in words, the attempts made, and the provider's own message. */
function failureReason(error: { type: LlmErrorKind; message?: string }, attempts: number): string {
  const tries = attempts > 1 ? ` (after ${attempts} attempts)` : '';
  const detail = error.message?.trim();
  return (
    `${friendlyLlmError(error.type)}${tries}` +
    (detail ? ` Provider said: ${clipOutput(detail, ERROR_DETAIL_MAX_CHARS).text}` : '')
  );
}

function report(outcome: string, text: string, calls: string[], steps: number): string {
  const counts = new Map<string, number>();
  for (const name of calls) counts.set(name, (counts.get(name) ?? 0) + 1);
  const summary = [...counts.entries()].map(([name, count]) => `${name}×${count}`).join(', ');
  return (
    `Helper bot ${outcome} — ${steps} model call${steps === 1 ? '' : 's'}, ${calls.length} tool call${calls.length === 1 ? '' : 's'}${summary ? ` (${summary})` : ''}.\n\n` +
    `Report:\n${clipOutput(text || '(the helper bot said nothing)', REPORT_MAX_CHARS).text}`
  );
}

export function stepsOf(input: unknown, fallback: number, max: number): number {
  return typeof input === 'number' && Number.isFinite(input)
    ? Math.min(max, Math.max(1, Math.floor(input)))
    : fallback;
}
