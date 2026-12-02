/**
 * What a chat has going on behind it, as the indicator above the message
 * box reads it (background-activity.model.ts): the sub-agents working in
 * the background, the ones that lately failed, and the sleep the chat is
 * in, if any. Types only — the server fills them (background.ts) and the
 * page's model decides what to show.
 */

export interface BackgroundAgentView {
  /** The delegating call that started it: the handle Stop and the transcript take. */
  toolUseId: string;
  taskId: string | null;
  /** Its task's number in the chat's list; null once the task is gone. */
  taskNumber: number | null;
  /** The task's title, or the first line of what it was asked when it has no task. */
  title: string;
  status: 'running' | 'failed';
  readOnly: boolean;
  steps: number;
  maxSteps: number;
  toolCalls: number;
  /** The tool it last reached for, by name. */
  lastTool: string | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface BackgroundSleepView {
  /** When the chat wakes on its own. */
  deadlineAt: string;
  /** What it is waiting for, in the assistant's words; null when it gave none. */
  reason: string | null;
}

export interface ChatBackgroundView {
  agents: BackgroundAgentView[];
  sleep: BackgroundSleepView | null;
}
