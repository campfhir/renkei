/**
 * Starting a run — the one path every trigger kind goes through.
 *
 * Schedules, connector events, API calls, agent chains, and the owner's
 * "Run now" button all end here: guards, then an `agent_runs` row with the
 * definition SNAPSHOT (instructions + tools) frozen in, then a bare `{ runId }` message onto the
 * agent_jobs queue under ordering key `agent:{agentId}` (one agent's runs
 * strictly serial; different agents parallel).
 *
 * The guards live here and not in the callers because a guard with N call
 * sites is a guard with N-1 chances to be forgotten:
 *   - cycle: the triggering chain (`lineage`) may not already contain this
 *     agent — A→B→A stops at the second A.
 *   - depth: chains stop at the org's agentMaxChainDepth.
 *   - daily cap: runs created in the last 24h stop at agentMaxRunsPerDay —
 *     the brake on a runaway trigger, priced per org.
 *   - per-owner and per-trigger ceilings beside it, as fractions of the org
 *     cap, so one member or one leaked API key cannot spend everyone's day.
 *   - token limit: the owner's weekly or monthly token limit, or the run's
 *     model's own (@renkei/settings' token-limits). Checked here, when the
 *     run is made, and not again: a run already queued or going finishes.
 *
 * A refused run returns a typed reason so the caller can put it where its
 * kind surfaces failures (a trigger's last_error, an API 429, a parent
 * run's record).
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, ORGANIZATION_BACKGROUND_SUBJECT, type LlmCallBreakdown } from '@renkei/db';
import type { QueueProducer } from '@renkei/queue';
import { checkTokenLimit, getOrgSettings, tokenLimitMessage } from '@renkei/settings';
import { ok, err, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { AgentDefinition } from './definition';
import { cleanTaskTitle, taskTitleOf } from './task-title';
import { isOrganizationBot, spenderOf } from './organization-bot';

export interface CreateAgentRunInput {
  agentId: string;
  ownerSubject: string;
  definition: AgentDefinition;
  /** Resolved model recorded for history; null = org default at claim time. */
  llmModelId: string | null;
  triggerId: string | null;
  /** 'chat': a person handed the agent a task from a chat (apps/web/lib/chat/agent-asks.ts). */
  triggerKind: 'event' | 'schedule' | 'agent' | 'api' | 'manual' | 'chat';
  triggeredBySubject?: string;
  /** Identifiers + small content; callers cap size before handing it over. */
  initialState?: Record<string, unknown>;
  /**
   * The task's name, in a few plain words; stored in the clear and shown
   * wherever the task is listed. Left out, the name is read from what the
   * task is started with (task-title.ts), and a task that carries nothing
   * to name it by stays unnamed until the agent names it as it finishes.
   */
  title?: string;
  parentRunId?: string;
  /** Ancestor agent ids of the triggering chain (parent's lineage + parent). */
  lineage?: string[];
}

/**
 * Where a started run is noted: each process passes its own logger's debug
 * (a shared package has no logger of its own). `subject` is the owner's, so
 * the line shows on the owner's Activity page as well as an operator's.
 */
export type RunQueuedLogger = (message: string, meta: Record<string, unknown>) => void;

export interface CreateAgentRunOptions {
  log?: RunQueuedLogger;
}

export type CreateAgentRunError =
  | 'AGENT_CYCLE'
  | 'CHAIN_TOO_DEEP'
  | 'DAILY_RUN_CAP'
  /** The agent's owner is at their token limit; the message says which, and when it resets. */
  | 'TOKEN_LIMIT'
  | 'DB_ERROR'
  | 'QUEUE_ERROR';

/** Share of the org's daily cap one owner's runs may take, and the least that allows. */
export const OWNER_RUN_SHARE = 0.5;
export const OWNER_RUN_FLOOR = 20;
/**
 * The same for one event or API trigger. Schedules (bounded by their own
 * cadence) and manual runs (a person) are not held to it.
 */
export const TRIGGER_RUN_SHARE = 0.25;
export const TRIGGER_RUN_FLOOR = 10;

export function ownerDailyRunCap(orgCap: number): number {
  return Math.max(OWNER_RUN_FLOOR, Math.ceil(orgCap * OWNER_RUN_SHARE));
}

export function triggerDailyRunCap(orgCap: number): number {
  return Math.max(TRIGGER_RUN_FLOOR, Math.ceil(orgCap * TRIGGER_RUN_SHARE));
}

export async function createAgentRun(
  producer: QueueProducer,
  input: CreateAgentRunInput,
  options: CreateAgentRunOptions = {}
): Promise<Result<{ runId: string }, CreateAgentRunError>> {
  const lineage = input.lineage ?? [];

  if (lineage.includes(input.agentId)) {
    return err('AGENT_CYCLE' as const, {
      message: 'This bot already ran earlier in this chain.',
    });
  }

  const settingsResult = await getOrgSettings();
  if (!settingsResult.ok) return err('DB_ERROR' as const);
  const settings = settingsResult.val;

  if (lineage.length >= settings.agentMaxChainDepth) {
    return err('CHAIN_TOO_DEEP' as const, {
      message: `Bot chains stop after ${settings.agentMaxChainDepth} bots.`,
    });
  }

  const runs = getDataStore().agentRuns;
  const countResult = await wrapAsync(
    () => runs.countCreatedSince(new Date(Date.now() - 24 * 60 * 60 * 1000)),
    'DB_ERROR' as const
  );
  if (!countResult.ok) return countResult;
  if (countResult.val >= settings.agentMaxRunsPerDay) {
    return err('DAILY_RUN_CAP' as const, {
      message: `This organization has reached its ${settings.agentMaxRunsPerDay} runs per day.`,
    });
  }

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const ownerCap = ownerDailyRunCap(settings.agentMaxRunsPerDay);
  const ownerCount = await wrapAsync(
    () => runs.countCreatedSince(since, { ownerSubject: input.ownerSubject }),
    'DB_ERROR' as const
  );
  if (!ownerCount.ok) return ownerCount;
  // The organization's bots are not one account's: together they answer
  // to the organization's cap above, and to no owner's share of it.
  if (ownerCount.val >= ownerCap && !isOrganizationBot(input.ownerSubject)) {
    return err('DAILY_RUN_CAP' as const, {
      message: `Runs owned by this account have reached ${ownerCap} per day.`,
    });
  }
  if (input.triggerId && (input.triggerKind === 'event' || input.triggerKind === 'api')) {
    const triggerCap = triggerDailyRunCap(settings.agentMaxRunsPerDay);
    const triggerCount = await wrapAsync(
      () => runs.countCreatedSince(since, { triggerId: input.triggerId ?? undefined }),
      'DB_ERROR' as const
    );
    if (!triggerCount.ok) return triggerCount;
    if (triggerCount.val >= triggerCap) {
      return err('DAILY_RUN_CAP' as const, {
        message: `This trigger has reached ${triggerCap} runs per day.`,
      });
    }
  }
  // The owner's spend, whoever or whatever asked: an agent's tokens are its
  // owner's (llm_calls.subject), so the owner's limit is the one it runs under.
  // An organization's bot has no owner to spend as: its tokens are the
  // person's who asked, and the organization's alone when nobody did
  // (organization-bot.ts).
  const spender = spenderOf({
    ownerSubject: input.ownerSubject,
    triggeredBySubject: input.triggeredBySubject ?? null,
  });
  const block = await checkTokenLimit(spender, input.llmModelId);
  if (block) {
    return err('TOKEN_LIMIT' as const, {
      // How much the owner has used is the owner's to see: someone else who
      // started the run (an access grantee, an API caller) is told only that
      // the limit is reached.
      message: tokenLimitMessage(block, {
        whose: isOrganizationBot(input.ownerSubject)
          ? spender === input.ownerSubject
            ? 'The organization has'
            : 'You have'
          : "This bot's owner has",
        showUsage: input.triggeredBySubject
          ? input.triggeredBySubject === spender
          : input.triggerKind !== 'api',
      }),
    });
  }

  const runId = randomUUID();
  const insertResult = await wrapAsync(
    () =>
      runs.createQueued({
        id: runId,
        agentId: input.agentId,
        ownerSubject: input.ownerSubject,
        triggerId: input.triggerId,
        triggerKind: input.triggerKind,
        triggeredBySubject: input.triggeredBySubject ?? null,
        parentRunId: input.parentRunId ?? null,
        lineage,
        definitionSnapshot: input.definition,
        llmModelId: input.llmModelId,
        initialState: input.initialState ?? null,
        title:
          cleanTaskTitle(input.title) ??
          taskTitleOf({ triggerKind: input.triggerKind, initialState: input.initialState }),
      }),
    'DB_ERROR' as const
  );
  if (!insertResult.ok) return insertResult;

  const enqueueResult = await producer.enqueue({
    // The agent id is a fairness LANE on the source (like `knowledge:jira`
    // on the embedding queue): the ordering key below serializes THIS
    // agent's runs, and the lane keeps its backlog from delaying claims for
    // every other agent.
    source: `agents:${input.agentId}`,
    type: 'run',
    payload: { runId },
    orderingKey: `agent:${input.agentId}`,
  });
  if (!enqueueResult.ok) {
    // A queued row with no message would sit as 'queued' forever; better no
    // trace than a phantom. Best effort — the janitor also sweeps orphans.
    await wrapAsync(() => runs.deleteRun(runId), 'DB_ERROR' as const);
    return err('QUEUE_ERROR' as const);
  }
  options.log?.('run {runId} queued for bot {agentId} ({triggerKind})', {
    component: 'agents/runs',
    runId,
    agentId: input.agentId,
    triggerKind: input.triggerKind,
    triggerId: input.triggerId,
    parentRunId: input.parentRunId ?? null,
    subject: input.ownerSubject,
  });

  // The durable run log (migration 083): one timestamped row per run, the
  // ledger the usage page counts in the viewer's own day. Same best-effort
  // posture; finalization upserts, so a missed insert still leaves a row.
  await wrapAsync(
    () =>
      runs.logRunCreated({
        runId,
        agentId: input.agentId,
        ownerSubject: input.ownerSubject,
        triggerKind: input.triggerKind,
        status: 'queued',
        askedBySubject: input.triggeredBySubject ?? null,
        askedByAgentId: lineage[lineage.length - 1] ?? null,
      }),
    'DB_ERROR' as const
  );

  return ok({ runId });
}

/**
 * Whether this agent already has a run in flight — queued or actively
 * running. The single source of truth for the "Run now" button's and the
 * agent_run_now MCP tool's own concurrency guard: both ask a person before
 * piling a manual run on top of one already going, rather than silently
 * queuing a second. Automatic triggers (schedule, event, api key, an agent
 * chain) never call this — they already run concurrently by design,
 * serialized only by the queue's ordering key (see `orderingKey` above).
 */
export async function findInProgressRun(
  agentId: string
): Promise<{ id: string; status: string } | null> {
  return getDataStore().agentRuns.findInProgress(agentId);
}

/** The longest note an owner may attach to a resume. */
export const RESUME_GUIDANCE_MAX_CHARS = 2_000;

export interface ResumeAgentRunInput {
  agentId: string;
  runId: string;
  /** The run's owner_subject — whose grants it keeps acting under. */
  ownerSubject: string;
  /** Who asked — the owner, or a grantee troubleshooting for them. */
  resumedBySubject: string;
  /** What to do differently; trimmed, capped, optional. */
  guidance?: string;
}

export type ResumeAgentRunError =
  | 'NOT_FOUND'
  /** The run is not in 'failed' — only a failed run can be picked back up. */
  | 'NOT_FAILED'
  | 'DB_ERROR'
  | 'QUEUE_ERROR';

export interface ResumedAgentRun {
  runId: string;
}

/**
 * Pick a failed run back up where it stopped — the same run row, the same
 * snapshot, the same conversation, with a fresh budget and, when the owner
 * adds one, a note on what to do differently.
 *
 * Why this needs no new machinery: the engine's only memory is the turn
 * rows — every re-entry (a crash, a wake after a staged batch or a
 * question) rebuilds the conversation from them. A failed run is a run
 * whose conversation simply stopped. So a resume puts the row back to
 * 'queued' with the failure cleared and the resume recorded
 * (`resumed_at`, `resume_count`, `resume_guidance`), and enqueues the same
 * bare `{ runId }` message every other start uses. The engine sees
 * `resumed_at` later than its last turn, tells the agent the run stopped,
 * passes on the guidance, and the budget it counts starts from the resume
 * (turns before `resumed_at` are history, not spend).
 *
 * Contrast with "run again" (the rerun route): that starts a NEW run of
 * the agent AS IT STANDS NOW on the old input, for when the instructions
 * were wrong. This keeps the run, for when they were fine and the run
 * needs another go — a transient tool error, a value the owner can
 * correct in a sentence.
 *
 * Cancel-request flags are cleared: a resume is the owner asking for the
 * opposite of a cancel, and a stale flag would stop the run at its first
 * checkpoint. `active_ms` is cleared for a fresh time budget.
 */
export async function resumeAgentRun(
  producer: QueueProducer,
  input: ResumeAgentRunInput
): Promise<Result<ResumedAgentRun, ResumeAgentRunError>> {
  const runs = getDataStore().agentRuns;
  const runResult = await wrapAsync(
    () => runs.findForResume(input.runId, input.agentId, input.ownerSubject),
    'DB_ERROR' as const
  );
  if (!runResult.ok) return runResult;
  const run = runResult.val;
  if (!run) return err('NOT_FOUND' as const);
  if (run.status !== 'failed') {
    return err('NOT_FAILED' as const, {
      message: `This run ${run.status === 'canceled' ? 'was canceled' : `is ${run.status}`} — only a failed run can be resumed.`,
    });
  }

  const guidance = (input.guidance ?? '').trim().slice(0, RESUME_GUIDANCE_MAX_CHARS) || null;

  const flipped = await wrapAsync(
    () =>
      runs.markResumed(input.runId, {
        resumedBy: input.resumedBySubject,
        guidance,
        // Recorded for the failure story; the engine re-opens nothing by it.
        failure: run.error,
      }),
    'DB_ERROR' as const
  );
  if (!flipped.ok) return flipped;
  if (!flipped.val) {
    return err('NOT_FAILED' as const, { message: 'This run was already resumed.' });
  }

  const enqueueResult = await producer.enqueue({
    source: `agents:${input.agentId}`,
    type: 'run',
    payload: { runId: input.runId },
    orderingKey: `agent:${input.agentId}`,
  });
  if (!enqueueResult.ok) {
    // A 'queued' row with no message would sit until the stuck-run
    // janitor failed it hours later, with the original error gone. Put
    // the failure back the way it was.
    await wrapAsync(
      () => runs.restoreFailure(input.runId, { error: run.error, errorKind: run.errorKind }),
      'DB_ERROR' as const
    );
    return err('QUEUE_ERROR' as const);
  }

  // The durable log reads 'failed' for this run until the engine
  // finalizes it again; say it is back in flight so the usage page does
  // not count a run that is running as a failure meanwhile. Best effort,
  // like every write to the ledger.
  await wrapAsync(() => runs.markLogQueued(input.runId), 'DB_ERROR' as const);

  return ok({ runId: input.runId });
}

/**
 * The ledger columns that carry a step id are typed uuid (a holdover from
 * the step model); a run's turns are not steps, so anything that is not a
 * uuid is recorded as no step at all rather than costing the whole row.
 */
function uuidOrNull(value: string | null | undefined): string | null {
  return value && /^[0-9a-fA-F-]{36}$/.test(value) ? value : null;
}

export interface RecordAgentRunOutcomeInput {
  agentId: string;
  runId: string;
  ownerSubject: string;
  status: 'succeeded' | 'failed' | 'stopped' | 'canceled';
  errorKind?: string | null;
  error?: string | null;
}

/**
 * Finalize a run's row in the durable run log (migration 083): its
 * outcome, and — when it failed — the kind, the code and the clipped
 * message; for every status, what the run cost. Written beside
 * the counter tallies with the same best-effort posture.
 *
 * An upsert rather than an update: the log row is normally inserted at
 * run creation, but that insert is itself best-effort, and a run that
 * finished must still leave a record.
 *
 * The cost figures and the attempt's outcome code are read back out of
 * `agent_run_steps` here rather than threaded through the engine: the
 * engine has already written every attempt row by the time it finalizes,
 * and one aggregate query is cheaper to keep right than a running total
 * carried across every code path that can end a run.
 */
export async function recordAgentRunOutcome(
  input: RecordAgentRunOutcomeInput
): Promise<Result<void, 'DB_ERROR'>> {
  const failed = input.status === 'failed';
  const result = await wrapAsync(
    () =>
      getDataStore().agentRuns.recordOutcome({
        runId: input.runId,
        agentId: input.agentId,
        ownerSubject: input.ownerSubject,
        status: input.status,
        errorKind: failed && input.errorKind ? input.errorKind.slice(0, 32) : null,
        error: failed && input.error ? input.error.slice(0, 2000) : null,
        failed,
      }),
    'DB_ERROR' as const
  );
  if (!result.ok) return err('DB_ERROR' as const, { cause: result.err });
  return ok(undefined);
}

/** What the platform does for a bot without anyone being charged for it. */
export type BackgroundPurpose =
  'agent_description' | 'agent_draft' | 'agent_memory' | 'team_context';

export interface RecordLlmCallInput {
  /** Whose spend it is: the run's owner, or the person the call served. */
  subject: string;
  agentId: string | null;
  /** The chat the call was made in, so usage can tell its surface's cache apart. */
  chatId?: string | null;
  runId?: string | null;
  stepId?: string | null;
  /**
   * `context_window`: a call made beside a chat's turn rather than as one —
   * the automatic title (chat-title-tools.ts). Counted in the totals, never
   * in a chat's own turns or the auto-compaction budget.
   * `instructions_refine`: a space's instructions rewritten on an
   * editor's ask (apps/web/lib/chat/refine-instructions.ts).
   * `prompt_refine`: a library prompt rewritten or drafted on an editor's
   * ask (apps/web/lib/chat/refine-prompt.ts), one row per model call.
   * `pipeline_assistant`: the pipeline builder's assistant reading a
   * repository and proposing (apps/web/lib/ci/assistant-jobs.ts), one row
   * per model call, attributed to the person who asked.
   * `ci_block_draft`: a CI building block written from a description
   * (apps/web/lib/ci/draft-block.ts), attributed to who asked.
   * `agent_description`, `agent_draft`, `agent_memory`: a bot's description
   * written after a save (apps/web/lib/agents/describe.ts), a bot drafted
   * from prose (draft-from-prose.ts) and its memory folded
   * (apps/worker-agents/src/memory-compaction.ts). Upkeep, recorded as the
   * organization's by `recordBackgroundCall` and never metered.
   * `briefing`: a person's Home briefing written in the background
   * (apps/worker-agents/src/briefing.ts), one row per model call. Never
   * counted against their token limits (the store's UNMETERED_PURPOSES).
   * `project_lead`: choosing which of a person's bots takes a project
   * deliverable (apps/web/lib/projects/lead-bot.ts), attributed to them.
   * `project_update`: drafting a project's update from its plan
   * (apps/web/lib/projects/update-draft.ts), attributed to who asked.
   * `project_file_details`: describing a file in a project's SharePoint
   * folder for the library's columns (apps/web/lib/projects/describe-file.ts),
   * attributed to who added it.
   * `compaction`: a chat's older messages folded into its summary
   * (apps/web/lib/chat/compaction.ts), one row per model call, attributed
   * to the chat's owner.
   * `suggestions`: the prompts a chat suggests over its box
   * (apps/web/lib/chat/suggested-prompts.ts), attributed to the chat's
   * owner and, like a briefing, never counted against their limits.
   * `user_context`: a shorter version written of what a person told Renkei
   * about themselves (apps/web/lib/context/condense.ts), attributed to
   * them and never counted against their limits.
   * `team_context`: a shorter version written of a team's context for its
   * members' prompts (apps/web/lib/teams/context.ts). The organization's,
   * by `recordBackgroundCall`, and never metered.
   */
  purpose:
    | 'run'
    | 'optimize'
    | 'chat'
    | 'context_window'
    | 'compaction'
    | 'suggestions'
    | 'user_context'
    | 'artifact_digest'
    | 'instructions_refine'
    | 'prompt_refine'
    | 'pipeline_assistant'
    | 'ci_block_draft'
    | BackgroundPurpose
    | 'briefing'
    | 'project_lead'
    | 'project_update'
    | 'project_file_details';
  /** Every prompt token the model read, cache-served or not. */
  inputTokens: number;
  outputTokens: number;
  /** The cached portions of inputTokens (migration 097); omitted = not reported. */
  cacheReadInputTokens?: number;
  cacheWriteInputTokens?: number;
  /** The tokens by what they were (migration 252); omitted = not broken down. */
  breakdown?: LlmCallBreakdown | null;
  /**
   * What the tokens were spent on (migration 098): the provider and model
   * NAME as resolved for this call, plus the config row that answered.
   * The name is what costs are read against — a config row can be
   * re-pointed at another model later, the name on the row cannot.
   */
  model?: LlmCallModel | null;
  /**
   * Wall time of the call(s) this row counts (migration 125): one call for
   * a chat's or a sub-agent's row, one model turn for a run's.
   * Omitted = not measured.
   */
  durationMs?: number | null;
}

export interface LlmCallModel {
  provider: string;
  model: string;
  /** The `llm_model_configs` row, as a soft reference. */
  llmModelId: string | null;
}

/**
 * One row in the token ledger (migration 085). Skipped when both counts
 * are zero, like the counter tally; best effort, like everything here.
 */
export async function recordLlmCall(input: RecordLlmCallInput): Promise<Result<void, 'DB_ERROR'>> {
  if (input.inputTokens === 0 && input.outputTokens === 0) return ok(undefined);
  const result = await wrapAsync(
    () =>
      getDataStore().usage.recordLlmCall({
        subject: input.subject,
        agentId: input.agentId,
        chatId: input.chatId ?? null,
        runId: input.runId ?? null,
        stepId: uuidOrNull(input.stepId),
        purpose: input.purpose,
        inputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
        cacheReadInputTokens: input.cacheReadInputTokens ?? null,
        cacheWriteInputTokens: input.cacheWriteInputTokens ?? null,
        breakdown: input.breakdown ?? null,
        llmModelId: input.model?.llmModelId ?? null,
        provider: input.model?.provider ?? null,
        model: input.model?.model ?? null,
        durationMs:
          typeof input.durationMs === 'number' ? Math.max(0, Math.round(input.durationMs)) : null,
      }),
    'DB_ERROR' as const
  );
  if (!result.ok) return err('DB_ERROR' as const, { cause: result.err });
  return ok(undefined);
}

/**
 * A bot's upkeep on the token ledger, as the organization's: on no person's
 * usage, against nobody's limit. No bot is named on the row, or the call
 * would count among that bot's own tokens. Best effort.
 */
export async function recordBackgroundCall(input: {
  purpose: BackgroundPurpose;
  usage: Pick<
    RecordLlmCallInput,
    'inputTokens' | 'outputTokens' | 'cacheReadInputTokens' | 'cacheWriteInputTokens'
  >;
  model: LlmCallModel;
  durationMs: number;
}): Promise<Result<void, 'DB_ERROR'>> {
  const { usage } = input;
  return recordLlmCall({
    subject: ORGANIZATION_BACKGROUND_SUBJECT,
    agentId: null,
    purpose: input.purpose,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadInputTokens: usage.cacheReadInputTokens,
    cacheWriteInputTokens: usage.cacheWriteInputTokens,
    model: input.model,
    durationMs: input.durationMs,
  });
}
