export interface BackgroundAgentView {
  toolUseId: string;
  taskId: string | null;
  /** invariant: null once the task is gone. */
  taskNumber: number | null;
  /** invariant: the first line of what it was asked when it has no task. */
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
  deadlineAt: string;
  /** invariant: null when the assistant gave none. */
  reason: string | null;
}

export interface BackgroundWatchView {
  id: string;
  prNumber: number;
  repoFullName: string;
  /** invariant: null when the watch never kept it. */
  branch: string | null;
  pipelines: boolean;
  reviews: boolean;
  mergeWhenGreen: boolean;
  expiresAt: string;
}

export interface ChatBackgroundView {
  agents: BackgroundAgentView[];
  sleep: BackgroundSleepView | null;
  watches: BackgroundWatchView[];
}
