/**
 * invariant: types only. The server fills them (background.ts) and the
 * page's model (background-activity.model.ts) decides what to show.
 */

export interface BackgroundAgentView {
  /** invariant: the delegating call that started it: the handle Stop and the transcript take. */
  toolUseId: string;
  taskId: string | null;
  /** invariant: null once the task is gone. */
  taskNumber: number | null;
  /** invariant: the task's title, or the first line of what it was asked when it has no task. */
  title: string;
  status: 'running' | 'failed';
  readOnly: boolean;
  steps: number;
  maxSteps: number;
  toolCalls: number;

  lastTool: string | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface BackgroundSleepView {
  /** invariant: when the chat wakes on its own. */
  deadlineAt: string;
  /** invariant: in the assistant's words; null when it gave none. */
  reason: string | null;
}

/** invariant: a watch from code_pr_subscribe: what arrives on the pull request wakes the chat. */
export interface BackgroundWatchView {
  /** invariant: the handle Stop takes. */
  id: string;
  prNumber: number;
  repoFullName: string;
  /** invariant: the branch the pull request comes from; null when the watch never kept it. */
  branch: string | null;
  pipelines: boolean;
  reviews: boolean;
  /** invariant: the pull request is merged the moment a pipeline passes. */
  mergeWhenGreen: boolean;
  /** invariant: when the watch ends on its own if nothing more arrives. */
  expiresAt: string;
}

export interface ChatBackgroundView {
  agents: BackgroundAgentView[];
  sleep: BackgroundSleepView | null;
  watches: BackgroundWatchView[];
}
