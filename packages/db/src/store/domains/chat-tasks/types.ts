/**
 * invariant: a chat has at most one wait. Title, detail, progress note and
 * result are sealed under the chat's key; the store keeps them as given and the
 * web app opens them (apps/web/lib/chat/tasks/store.ts).
 *
 * why: every rule (which status may follow which, what a dependency blocks,
 * when a wait fires) is the caller's (apps/web/lib/chat/tasks/graph.ts).
 */

export type ChatTaskStatus =
  'pending' | 'in_progress' | 'waiting' | 'completed' | 'failed' | 'cancelled';

export type ChatTaskCreator = 'assistant' | 'subagent' | 'person';

export interface ChatTaskRecord {
  id: string;
  chatId: string;
  parentId: string | null;
  /** invariant: the task's short handle in its chat: 1, 2, 3… in the order they were made. */
  number: number;
  /** invariant: sealed, as stored. */
  title: string;
  /** invariant: sealed, as stored. */
  detail: string | null;
  status: ChatTaskStatus;
  /** invariant: 0–100; null until someone said how far along it is. */
  progress: number | null;
  /** invariant: sealed, as stored. */
  progressNote: string | null;
  /** invariant: sealed, as stored. */
  result: string | null;
  /** invariant: ids of this chat's tasks that must be completed before this one starts. */
  dependsOn: string[];
  createdBy: ChatTaskCreator;
  createdAt: Date;
  updatedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export interface NewChatTask {
  chatId: string;
  parentId: string | null;
  title: string;
  detail: string | null;
  status: ChatTaskStatus;
  dependsOn: string[];
  createdBy: ChatTaskCreator;
  startedAt: Date | null;
}

/** invariant: absent leaves the column as it is. */
export interface ChatTaskPatch {
  title?: string;
  detail?: string | null;
  status?: ChatTaskStatus;
  progress?: number | null;
  progressNote?: string | null;
  result?: string | null;
  dependsOn?: string[];
  startedAt?: Date | null;
  finishedAt?: Date | null;
}

export type ChatTaskWaitEvent = 'completed' | 'failed' | 'cancelled';

export interface ChatTaskWaitRecord {
  chatId: string;
  taskIds: string[];
  events: ChatTaskWaitEvent[];
  mode: 'any' | 'all';
  deadlineAt: Date | null;
  /** invariant: the model's words, sealed as stored; null when it gave none. */
  reason: string | null;
  /**
   * invariant: the woken turn runs as the chat's owner, with the roles they had
   * when it suspended.
   */
  subject: string;
  roles: string[];
  createdAt: Date;
}

export type NewChatTaskWait = Omit<ChatTaskWaitRecord, 'createdAt' | 'reason'> & {
  reason?: string | null;
};

export interface ChatTaskStore {
  /** invariant: ordered by number. */
  list(chatId: string): Promise<ChatTaskRecord[]>;
  get(chatId: string, id: string): Promise<ChatTaskRecord | null>;
  /** invariant: numbered one past the chat's highest. */
  create(task: NewChatTask): Promise<ChatTaskRecord>;
  /** invariant: also sets the updated time; null when the chat has no such task. */
  update(chatId: string, id: string, patch: ChatTaskPatch): Promise<ChatTaskRecord | null>;
  /**
   * invariant: every subtask beneath them goes too, and their ids come out of
   * the remaining tasks' `dependsOn`. Returns how many rows went.
   */
  delete(chatId: string, ids: string[]): Promise<number>;
  /** invariant: null when the chat is not suspended. */
  getWait(chatId: string): Promise<ChatTaskWaitRecord | null>;
  /** invariant: replaces any wait the chat had. */
  putWait(wait: NewChatTaskWait): Promise<ChatTaskWaitRecord>;
  /**
   * invariant: true only for the caller that removed it, so of two that race to
   * fire one wait, one wins.
   */
  clearWait(chatId: string): Promise<boolean>;
  /** invariant: deadline at or before `now`, earliest first, ties by chat id. */
  listDueWaits(now: Date, limit: number): Promise<ChatTaskWaitRecord[]>;
}
