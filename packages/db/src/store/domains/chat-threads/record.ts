import type { Selectable } from 'kysely';
import type { ChatMessages, ChatSubagentRuns, ChatSummaries, ChatTurns } from '../../../db.types';
import type {
  ChatBackgroundRunRecord,
  ChatMessageRecord,
  ChatSubagentRunRecord,
  ChatSummaryRecord,
  ChatTurnRecord,
} from './types';

const date = (value: Date | string) => new Date(value);
const dateOrNull = (value: Date | string | null) => (value ? new Date(value) : null);

export function subagentRunFromRow(
  row: Selectable<ChatSubagentRuns> & { model_label: string | null }
): ChatSubagentRunRecord {
  return {
    id: row.id,
    chatId: row.chat_id,
    turnId: row.turn_id,
    toolUseId: row.tool_use_id,
    status: row.status,
    task: row.task,
    instructions: row.instructions,
    readOnly: row.read_only,
    taskId: row.task_id,
    background: row.background,
    llmModelId: row.llm_model_id,
    provider: row.provider,
    model: row.model,
    modelLabel: row.model_label,
    steps: row.steps,
    maxSteps: row.max_steps,
    toolCalls: row.tool_calls,
    lastTool: row.last_tool,
    transcript: row.transcript,
    report: row.report,
    error: row.error,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    startedAt: date(row.started_at),
    updatedAt: date(row.updated_at),
    finishedAt: dateOrNull(row.finished_at),
  };
}

export function backgroundRunFromRow(
  row: Pick<
    Selectable<ChatSubagentRuns>,
    | 'tool_use_id'
    | 'task_id'
    | 'status'
    | 'task'
    | 'read_only'
    | 'steps'
    | 'max_steps'
    | 'tool_calls'
    | 'last_tool'
    | 'error'
    | 'started_at'
    | 'finished_at'
  >
): ChatBackgroundRunRecord {
  return {
    toolUseId: row.tool_use_id,
    taskId: row.task_id,
    status: row.status,
    task: row.task,
    readOnly: row.read_only,
    steps: row.steps,
    maxSteps: row.max_steps,
    toolCalls: row.tool_calls,
    lastTool: row.last_tool,
    error: row.error,
    startedAt: date(row.started_at),
    finishedAt: dateOrNull(row.finished_at),
  };
}

export function messageFromRow(row: Selectable<ChatMessages>): ChatMessageRecord {
  return {
    id: row.id,
    chatId: row.chat_id,
    turnId: row.turn_id,
    seq: row.seq,
    role: row.role,
    kind: row.kind,
    status: row.status,
    content: row.content,
    llmModelId: row.llm_model_id,
    provider: row.provider,
    model: row.model,
    stopReason: row.stop_reason,
    usage: row.usage ?? null,
    timing: row.timing ?? null,
    error: row.error,
    summaryId: row.summary_id,
    createdAt: date(row.created_at),
    updatedAt: date(row.updated_at),
  };
}

export function turnFromRow(row: Selectable<ChatTurns>): ChatTurnRecord {
  return {
    id: row.id,
    chatId: row.chat_id,
    status: row.status,
    kind: row.kind,
    llmModelId: row.llm_model_id,
    thinkingBudget: row.thinking_budget,
    iterations: row.iterations,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cancelRequestedAt: dateOrNull(row.cancel_requested_at),
    error: row.error,
    stage: row.stage,
    stageAt: dateOrNull(row.stage_at),
    toolPermission: row.tool_permission ?? null,
    suspendedAt: dateOrNull(row.suspended_at),
    resumeCount: row.resume_count,
    runner: row.runner ?? null,
    startedAt: date(row.started_at),
    updatedAt: date(row.updated_at),
    finishedAt: dateOrNull(row.finished_at),
  };
}

export function summaryFromRow(row: Selectable<ChatSummaries>): ChatSummaryRecord {
  return {
    id: row.id,
    chatId: row.chat_id,
    content: row.content,
    throughSeq: row.through_seq,
    foldedCount: row.folded_count,
    createdBy: row.created_by,
    createdAt: date(row.created_at),
  };
}
