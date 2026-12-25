/**
 * What a chat has going on behind it, as the indicator above the message
 * box reads it (background-activity.model.ts): the sub-agents working in
 * the background, the ones that lately ended, the sleep the chat is in,
 * if any, and the pull requests it is watching. Types only — the server fills them (background.ts) and the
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
  status: 'running' | 'completed' | 'failed' | 'interrupted';
  readOnly: boolean;
  /** A tool script (execute-tools.ts), not a helper bot: a program working through steps. */
  script: boolean;
  /** A script's place among the steps it named ("Reading each ticket · 2 of 5 steps done"); null when it named none. */
  scriptLine: string | null;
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

/** A pull request the chat is watching (code_pr_subscribe): what arrives on it wakes the chat. */
export interface BackgroundWatchView {
  /** The watch's id: the handle Stop takes. */
  id: string;
  prNumber: number;
  repoFullName: string;
  /** The branch the pull request comes from; null when the watch never kept it. */
  branch: string | null;
  pipelines: boolean;
  reviews: boolean;
  /** It is merged the moment a pipeline passes. */
  mergeWhenGreen: boolean;
  /**
   * The branch the pull request merged into, once the watch went on to
   * the pipeline that merge started there; null while it is open.
   */
  mergedInto: string | null;
  /** When the watch ends on its own if nothing more arrives. */
  expiresAt: string;
}

export interface ChatBackgroundView {
  agents: BackgroundAgentView[];
  sleep: BackgroundSleepView | null;
  watches: BackgroundWatchView[];
}
