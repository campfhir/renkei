/**
 * invariant: content comes back as stored, sealed under the chat's key
 * (apps/web/lib/chat/content-crypto.ts opens it), and JSON columns unparsed
 * beyond what pg does.
 */

import type { ChatTurnEngineStore } from './engine-types';

export type * from './engine-types';

export interface ChatMessageRecord {
  id: string;
  chatId: string;
  turnId: string | null;
  seq: number;
  role: string;
  kind: string;
  status: string;
  /** invariant: sealed blocks, as stored. */
  content: string;
  llmModelId: string | null;
  provider: string | null;
  model: string | null;
  stopReason: string | null;
  usage: unknown;
  timing: unknown;
  error: string | null;
  summaryId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChatTurnRecord {
  id: string;
  chatId: string;
  status: string;
  kind: string;
  llmModelId: string | null;
  thinkingBudget: number | null;
  iterations: number;
  inputTokens: number;
  outputTokens: number;
  cancelRequestedAt: Date | null;
  error: string | null;
  stage: string | null;
  stageAt: Date | null;
  toolPermission: unknown;
  suspendedAt: Date | null;
  resumeCount: number;
  runner: unknown;
  startedAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
}

export interface ChatSummaryRecord {
  id: string;
  chatId: string;
  /** invariant: sealed, as stored. */
  content: string;
  throughSeq: number;
  foldedCount: number;
  createdBy: string;
  createdAt: Date;
}

export interface ChatWidgetDecisionRecord {
  stateKey: string;
  /** invariant: as stored; the caller validates it. */
  state: unknown;
  decision: string;
  decidedBy: string;
}

export interface ChatThreadStore extends ChatTurnEngineStore {
  /** invariant: seq ascending. */
  listMessages(chatId: string): Promise<ChatMessageRecord[]>;
  /** invariant: seq ascending, ties by id. */
  listTurnMessages(turnId: string): Promise<ChatMessageRecord[]>;
  /** invariant: at most one turn runs per chat. */
  getActiveTurn(chatId: string): Promise<ChatTurnRecord | null>;
  countRunningForOwner(ownerSubject: string): Promise<number>;
  /** invariant: null when the turn is not that chat's. */
  getTurn(chatId: string, turnId: string): Promise<ChatTurnRecord | null>;
  /** invariant: the newest, ties by id. */
  latestSummary(chatId: string): Promise<ChatSummaryRecord | null>;
  /** invariant: by state key ascending. */
  listWidgetDecisions(chatId: string): Promise<ChatWidgetDecisionRecord[]>;
  getWidgetDecision(stateKey: string): Promise<unknown>;
  /** invariant: sealed; null when there is none. */
  getDraft(chatId: string): Promise<string | null>;
  saveDraft(chatId: string, sealed: string): Promise<void>;
  deleteDraft(chatId: string): Promise<void>;
  /** invariant: JSON as stored; null when there is none. */
  getQueue(chatId: string): Promise<unknown>;
  /** invariant: `queue` is JSON-serializable. */
  saveQueue(chatId: string, queue: unknown): Promise<void>;
  deleteQueue(chatId: string): Promise<void>;
  /**
   * invariant: every `running` turn, anyone's, last updated before
   * `staleBefore` ends interrupted with `error`, and its still-streaming
   * messages with it. Returned by id; `staleSince` is the update time they had
   * before this wrote over it.
   */
  interruptStaleTurns(staleBefore: Date, error: string): Promise<ChatStaleTurnRecord[]>;
}

/** invariant: as it was just before the interrupt. */
export interface ChatStaleTurnRecord {
  id: string;
  chatId: string;
  stage: string | null;
  staleSince: Date;
}
