/**
 * invariant: every trigger kind starts its run here: schedules, connector
 * events, API calls, agent chains and the owner's "Run now" button. The
 * `agent_runs` row freezes the definition snapshot (instructions + tools),
 * and the queue message is a bare `{ runId }` under ordering key
 * `agent:{agentId}`, so one agent's runs are strictly serial and different
 * agents run in parallel.
 *
 * why: the guards live here and not in the callers, because a guard with N
 * call sites is a guard with N-1 chances to be forgotten.
 *
 * invariant: the guards are:
 *   - cycle: the triggering chain (`lineage`) may not already contain this
 *     agent. A→B→A stops at the second A.
 *   - depth: chains stop at the org's agentMaxChainDepth.
 *   - daily cap: runs created in the last 24h stop at agentMaxRunsPerDay,
 *     the brake on a runaway trigger, priced per org.
 *   - per-owner and per-trigger ceilings beside it, as fractions of the org
 *     cap, so one member or one leaked API key cannot spend everyone's day.
 *   - token limit: the owner's weekly or monthly token limit, or the run's
 *     model's own (@renkei/settings' token-limits). Checked here, when the
 *     run is made, and not again: a run already queued or going finishes.
 *
 * why: a refused run returns a typed reason so the caller can put it where
 * its kind surfaces failures (a trigger's last_error, an API 429, a parent
 * run's record).
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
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
  /** invariant: recorded for history; null means the org default at claim time. */
  llmModelId: string | null;
  triggerId: string | null;
  /** invariant: 'chat' means a person handed the agent a task from a chat (apps/web/lib/chat/agent-asks.ts). */
  triggerKind: 'event' | 'schedule' | 'agent' | 'api' | 'manual' | 'chat';
  triggeredBySubject?: string;
  /** invariant: identifiers and small content; callers cap its size before handing it over. */
  initialState?: Record<string, unknown>;
  /**
   * security: stored in the clear and shown wherever the task is listed.
   *
   * invariant: left out, the name is read from what the task is started with
   * (task-title.ts), and a task that carries nothing to name it by stays
   * unnamed until the agent names it as it finishes.
   */
  title?: string;
  parentRunId?: string;
  /** invariant: the ancestor agent ids of the triggering chain: the parent's lineage plus the parent. */
  lineage?: string[];
}

/**
 * why: each process passes its own logger's debug, because a shared package
 * has no logger of its own. `subject` is the owner's, so the line shows on
 * the owner's Activity page as well as an operator's.
 */
export type RunQueuedLogger = (message: string, meta: Record<string, unknown>) => void;

export interface CreateAgentRunOptions {
  log?: RunQueuedLogger;
}

export type CreateAgentRunError =
  | 'AGENT_CYCLE'
  | 'CHAIN_TOO_DEEP'
  | 'DAILY_RUN_CAP'
  /** invariant: the agent's owner is at their token limit; the message says which, and when it resets. */
  | 'TOKEN_LIMIT'
  | 'DB_ERROR'
  | 'QUEUE_ERROR';

/** invariant: the share of the org's daily cap one owner's runs may take, and the least that share allows. */
export const OWNER_RUN_SHARE = 0.5;
export const OWNER_RUN_FLOOR = 20;
/**
 * why: only an event or API trigger is held to these. A schedule is bounded
 * by its own cadence and a manual run by a person.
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
  // why: the organization's bots are not one account's: together they answer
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
  // why: the owner's spend, whoever or whatever asked: an agent's tokens are its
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
      // security: how much the owner has used is the owner's to see: someone else
      // who started the run (an access grantee, an API caller) is told only that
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
    // why: the agent id is a fairness lane on the source (like `knowledge:jira`
    // on the embedding queue): the ordering key below serializes this agent's
    // runs, and the lane keeps its backlog from delaying claims for every
    // other agent.
    source: `agents:${input.agentId}`,
    type: 'run',
    payload: { runId },
    orderingKey: `agent:${input.agentId}`,
  });
  if (!enqueueResult.ok) {
    // why: a queued row with no message would sit as 'queued' forever; better no
    // trace than a phantom. Best effort: the janitor also sweeps orphans.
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

  // why: the durable run log (migration 083) holds one timestamped row per
  // run, the ledger the usage page counts in the viewer's own day. Best
  // effort like the rest; finalization upserts, so a missed insert still
  // leaves a row.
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
 * invariant: in flight means queued or actively running.
 *
 * why: the one concurrency guard of the "Run now" button and the
 * agent_run_now MCP tool: both ask a person before piling a manual run on
 * top of one already going, rather than silently queuing a second.
 * Automatic triggers (schedule, event, api key, an agent chain) never call
 * this. They run concurrently by design, serialized only by the queue's
 * ordering key (see `orderingKey` above).
 */
export async function findInProgressRun(
  agentId: string
): Promise<{ id: string; status: string } | null> {
  return getDataStore().agentRuns.findInProgress(agentId);
}

export const RESUME_GUIDANCE_MAX_CHARS = 2_000;

export interface ResumeAgentRunInput {
  agentId: string;
  runId: string;
  /** invariant: the run's owner_subject, whose grants it keeps acting under. */
  ownerSubject: string;
  /** invariant: the owner, or a grantee troubleshooting for them. */
  resumedBySubject: string;
  /** invariant: trimmed and cut to RESUME_GUIDANCE_MAX_CHARS. */
  guidance?: string;
}

export type ResumeAgentRunError =
  | 'NOT_FOUND'
  /** invariant: only a failed run can be picked back up. */
  | 'NOT_FAILED'
  | 'DB_ERROR'
  | 'QUEUE_ERROR';

export interface ResumedAgentRun {
  runId: string;
}

/**
 * invariant: a resume keeps the same run row, the same snapshot and the same
 * conversation, with a fresh budget and, when the owner adds one, a note on
 * what to do differently.
 *
 * why: this needs no new machinery. The engine's only memory is the turn
 * rows: every re-entry (a crash, a wake after a staged batch or a question)
 * rebuilds the conversation from them. A failed run is a run whose
 * conversation simply stopped. So a resume puts the row back to 'queued'
 * with the failure cleared and the resume recorded (`resumed_at`,
 * `resume_count`, `resume_guidance`), and enqueues the same bare
 * `{ runId }` message every other start uses. The engine sees `resumed_at`
 * later than its last turn, tells the agent the run stopped, passes on the
 * guidance, and counts its budget from the resume (turns before
 * `resumed_at` are history, not spend).
 *
 * why: "run again" (the rerun route) starts a new run of the agent as it
 * stands now on the old input, for when the instructions were wrong. This
 * keeps the run, for when they were fine and the run needs another go: a
 * transient tool error, a value the owner can correct in a sentence.
 *
 * why: cancel-request flags are cleared, because a resume is the owner
 * asking for the opposite of a cancel, and a stale flag would stop the run
 * at its first checkpoint. `active_ms` is cleared for a fresh time budget.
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
        // why: recorded for the failure story; the engine re-opens nothing by it.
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
    // why: a 'queued' row with no message would sit until the stuck-run
    // janitor failed it hours later, with the original error gone. So the
    // failure is put back the way it was.
    await wrapAsync(
      () => runs.restoreFailure(input.runId, { error: run.error, errorKind: run.errorKind }),
      'DB_ERROR' as const
    );
    return err('QUEUE_ERROR' as const);
  }

  // why: the durable log reads 'failed' for this run until the engine
  // finalizes it again. Saying it is back in flight keeps the usage page from
  // counting a run that is running as a failure meanwhile. Best effort,
  // like every write to the ledger.
  await wrapAsync(() => runs.markLogQueued(input.runId), 'DB_ERROR' as const);

  return ok({ runId: input.runId });
}

/**
 * why: the ledger columns that carry a step id are typed uuid (a holdover
 * from the step model). A run's turns are not steps, so anything that is
 * not a uuid is recorded as no step at all rather than costing the whole
 * row.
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
 * invariant: best effort, like the counter tallies this is written beside.
 * The row is the run's in the durable run log (migration 083).
 *
 * why: an upsert rather than an update. The log row is normally inserted at
 * run creation, but that insert is itself best-effort, and a run that
 * finished must still leave a record.
 *
 * why: the cost figures and the attempt's outcome code are read back out of
 * `agent_run_steps` rather than threaded through the engine. The engine has
 * already written every attempt row by the time it finalizes, and one
 * aggregate query is cheaper to keep right than a running total carried
 * across every code path that can end a run.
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

export interface RecordLlmCallInput {
  /** invariant: whose spend it is: the run's owner, or the person the call served. */
  subject: string;
  agentId: string | null;
  runId?: string | null;
  stepId?: string | null;
  /**
   * invariant: what each purpose means.
   * `context_window`: a call made beside a chat's turn rather than as one,
   * the automatic title (chat-title-tools.ts). Counted in the totals, never
   * in a chat's own turns or the auto-compaction budget.
   * `instructions_refine`: a space's instructions rewritten on an
   * editor's ask (apps/web/lib/chat/refine-instructions.ts).
   * `prompt_refine`: a library prompt rewritten or drafted on an editor's
   * ask (apps/web/lib/chat/refine-prompt.ts), one row per model call.
   * `pipeline_assistant`: the pipeline builder's assistant reading a
   * repository and proposing (apps/web/lib/ci/assistant-jobs.ts), one row
   * per model call, attributed to the person who asked.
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
   */
  purpose:
    | 'run'
    | 'optimize'
    | 'chat'
    | 'context_window'
    | 'artifact_digest'
    | 'instructions_refine'
    | 'prompt_refine'
    | 'pipeline_assistant'
    | 'briefing'
    | 'project_lead'
    | 'project_update'
    | 'project_file_details';
  /** invariant: every prompt token the model read, cache-served or not. */
  inputTokens: number;
  outputTokens: number;
  /** invariant: the cached portions of inputTokens (migration 097); omitted means not reported. */
  cacheReadInputTokens?: number;
  cacheWriteInputTokens?: number;
  /**
   * invariant: the provider and model name as resolved for this call, plus
   * the config row that answered (migration 098).
   *
   * why: the name is what costs are read against. A config row can be
   * re-pointed at another model later, the name on the row cannot.
   */
  model?: LlmCallModel | null;
  /**
   * invariant: wall time of the call(s) this row counts (migration 125): one
   * call for a chat's or a sub-agent's row, one model turn for a run's.
   * Omitted means not measured.
   */
  durationMs?: number | null;
}

export interface LlmCallModel {
  provider: string;
  model: string;
  /** invariant: the `llm_model_configs` row, as a soft reference. */
  llmModelId: string | null;
}

/**
 * invariant: skipped when both counts are zero, like the counter tally, and
 * best effort, like everything here. The row is one in the token ledger
 * (migration 085).
 */
export async function recordLlmCall(input: RecordLlmCallInput): Promise<Result<void, 'DB_ERROR'>> {
  if (input.inputTokens === 0 && input.outputTokens === 0) return ok(undefined);
  const result = await wrapAsync(
    () =>
      getDataStore().usage.recordLlmCall({
        subject: input.subject,
        agentId: input.agentId,
        runId: input.runId ?? null,
        stepId: uuidOrNull(input.stepId),
        purpose: input.purpose,
        inputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
        cacheReadInputTokens: input.cacheReadInputTokens ?? null,
        cacheWriteInputTokens: input.cacheWriteInputTokens ?? null,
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
