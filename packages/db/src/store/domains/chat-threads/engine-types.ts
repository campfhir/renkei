/** invariant: content goes in sealed and comes back as stored. */

import type { ChatMessageRecord, ChatTurnRecord } from './types';

/**
 * invariant: the row starts running; `runner` is what a resume needs,
 * JSON-serializable or null.
 */
export interface ChatTurnInsert {
  chatId: string;
  kind: string;
  llmModelId: string | null;
  thinkingBudget: number | null;
  runner: unknown;
  /** invariant: unique within the chat; a retry is answered with the turn, not a second one. */
  sendId?: string | null;
}

/** invariant: its rows so far, in seq order. */
export interface SentTurn {
  turnId: string;
  status: string;
  messages: { id: string; seq: number; role: string; kind: string; createdAt: Date }[];
}

/** invariant: appended at the chat's next seq; `content` is already sealed. */
export interface ChatMessageInsert {
  chatId: string;
  turnId: string | null;
  role: string;
  kind: string;
  status: string;
  content: string;
  llmModelId?: string | null;
  provider?: string | null;
  model?: string | null;
}

export interface InsertedChatMessage {
  id: string;
  seq: number;
  createdAt: Date;
}

/** invariant: absent fields stay. `usage` and `timing` are JSON objects or null. */
export interface ChatMessagePatch {
  content?: string;
  status?: string;
  stopReason?: string | null;
  usage?: unknown;
  timing?: unknown;
  error?: string | null;
}

export interface ChatTurnOutcome {
  status: string;
  error: string | null;
  iterations: number;
  inputTokens: number;
  outputTokens: number;
}

/** invariant: task and instructions are sealed. */
export interface ChatSubagentRunStart {
  chatId: string;
  turnId: string;
  toolUseId: string;
  task: string;
  instructions: string | null;
  readOnly: boolean;
  maxSteps: number;
  llmModelId: string | null;
  provider: string | null;
  model: string | null;
  /** invariant: a task of the chat's list; null when it was handed none. */
  taskId?: string | null;
  /** invariant: true when its delegating call answered at once and left it working. */
  background?: boolean;
}

/**
 * why: the chat's activity indicator reads it, so no transcript and no report,
 * only what it is on and how far it is.
 */
export interface ChatBackgroundRunRecord {
  toolUseId: string;
  taskId: string | null;
  status: string;
  /** invariant: sealed, as stored. */
  task: string;
  readOnly: boolean;
  steps: number;
  maxSteps: number;
  toolCalls: number;
  lastTool: string | null;
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

export interface ChatSubagentRunRecord {
  id: string;
  chatId: string;
  turnId: string;
  toolUseId: string;
  status: string;
  /** invariant: sealed, as stored. */
  task: string;
  instructions: string | null;
  readOnly: boolean;
  taskId: string | null;
  background: boolean;
  llmModelId: string | null;
  provider: string | null;
  model: string | null;
  /** invariant: the model config's label as it reads now; null once the config is gone. */
  modelLabel: string | null;
  steps: number;
  maxSteps: number;
  toolCalls: number;
  lastTool: string | null;
  /** invariant: sealed, as stored. */
  transcript: string | null;
  report: string | null;
  error: string | null;
  inputTokens: number;
  outputTokens: number;
  startedAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
}

export interface ChatTurnEngineStore {
  /** invariant: rejects with 23505 while the chat has a running turn already. */
  createTurn(turn: ChatTurnInsert): Promise<string>;
  turnForSend(chatId: string, sendId: string): Promise<SentTurn | null>;
  /**
   * invariant: all or nothing: the turn, its messages in order (each at the
   * chat's next seq) and, with `link`, the owner's listed artifacts of the chat
   * pointed at the message at `messageIndex`. Rejects with 23505 while another
   * turn runs.
   */
  openTurn(input: {
    turn: ChatTurnInsert;
    messages: Omit<ChatMessageInsert, 'chatId' | 'turnId'>[];
    link?: { messageIndex: number; ownerSubject: string; artifactIds: string[] };
  }): Promise<{ turnId: string; messages: InsertedChatMessage[] }>;
  /** invariant: appended at the chat's next seq. */
  insertMessage(message: ChatMessageInsert): Promise<InsertedChatMessage>;
  /**
   * invariant: the chat row is locked for the check and the insert; null when a
   * turn of the chat is running.
   */
  insertMessageWhenIdle(message: ChatMessageInsert): Promise<InsertedChatMessage | null>;
  getMessage(chatId: string, messageId: string): Promise<ChatMessageRecord | null>;
  /** invariant: bumps `updatedAt`. */
  updateMessage(messageId: string, patch: ChatMessagePatch): Promise<void>;
  deleteMessage(messageId: string): Promise<void>;
  /** invariant: only the turn's still-streaming messages change. */
  settleStreamingMessages(turnId: string, status: string): Promise<void>;
  /**
   * invariant: every message of the chat at or after `fromSeq`, the model's
   * artifacts on them and the turns they belonged to go in one transaction.
   * Returns the artifacts removed.
   */
  truncateFrom(chatId: string, fromSeq: number): Promise<{ id: string; blobKey: string }[]>;
  /**
   * invariant: `stageAt` moves only when the stage changed. Returns whether a
   * cancel was requested; false for a turn not running.
   */
  heartbeatTurn(turnId: string, iterations: number, stage: string | null): Promise<boolean>;
  /** invariant: clears its pending ask; a settled turn is left alone. */
  finishTurn(turnId: string, outcome: ChatTurnOutcome): Promise<void>;
  /** invariant: for a running turn left by its runner; its stage is cleared. */
  suspendTurn(turnId: string, iterations: number): Promise<void>;
  /**
   * invariant: claims running reply turns nobody runs (suspended, or a
   * heartbeat older than `staleSeconds`) resumed fewer than `maxResumes` times,
   * oldest heartbeat first. Each is unsuspended, its resume count bumped, its
   * ask and stage cleared. Returned by start, ties by id.
   */
  claimResumableTurns(options: {
    staleSeconds: number;
    maxResumes: number;
    limit: number;
  }): Promise<ChatTurnRecord[]>;
  /**
   * invariant: ends as interrupted the orphaned reply turns resumed
   * `maxResumes` times already, and their streaming messages. Returns their
   * ids, ascending.
   */
  interruptExhaustedTurns(options: {
    staleSeconds: number;
    maxResumes: number;
    error: string;
  }): Promise<string[]>;
  /** invariant: returns whether the turn was running. */
  requestTurnCancel(chatId: string, turnId: string): Promise<boolean>;
  /** invariant: `ask` is JSON-serializable; bumps `updatedAt`. */
  setToolPermission(turnId: string, ask: unknown): Promise<void>;
  /**
   * invariant: written only while the ask for `toolUseId` is unanswered;
   * returns whether it was.
   */
  decideToolPermission(
    chatId: string,
    turnId: string,
    toolUseId: string,
    answer: { decision: string; decidedAt: string }
  ): Promise<boolean>;
  /** invariant: parsed JSON as stored, or null. */
  getToolPermission(turnId: string): Promise<unknown>;
  clearToolPermission(turnId: string): Promise<void>;
  /**
   * invariant: the summary is sealed; the messages it folded are attributed to
   * it. Returns its id.
   */
  insertSummary(summary: {
    chatId: string;
    content: string;
    throughSeq: number;
    foldedCount: number;
    createdBy: string;
    messageIds: string[];
  }): Promise<string>;
  /** invariant: the first decision for a key wins; later ones change nothing. */
  recordWidgetDecision(decision: {
    chatId: string;
    stateKey: string;
    decision: string;
    state: unknown;
    decidedBy: string;
  }): Promise<void>;
  /**
   * invariant: newest chat first (by `updatedAt`, ties by chat id), newest
   * message first within one (seq descending).
   */
  searchMessages(
    chatIds: string[],
    options: { kinds: string[]; limit: number; offset: number }
  ): Promise<{ id: string; chatId: string; content: string }[]>;
  /** invariant: starts over the row a retry of the same call had. Returns its id. */
  startSubagentRun(run: ChatSubagentRunStart): Promise<string>;
  /** invariant: tokens are added to what it spent so far. */
  progressSubagentRun(
    runId: string,
    state: {
      steps: number;
      toolCalls: number;
      lastTool: string | null;
      inputTokens: number;
      outputTokens: number;
    }
  ): Promise<void>;
  /** invariant: transcript and report are sealed. */
  finishSubagentRun(
    runId: string,
    outcome: {
      status: string;
      steps: number;
      toolCalls: number;
      transcript: string | null;
      report: string | null;
      error: string | null;
    }
  ): Promise<void>;
  /** invariant: only the turn's runs still running end, interrupted with `error`. */
  interruptSubagentRuns(turnId: string, error: string): Promise<void>;
  /**
   * invariant: ends only runs still `running`, not touched since `idleSince`,
   * of a turn that is itself no longer running. Returns them by tool_use id.
   *
   * why: the loop touches its row every few seconds, so an untouched one was
   * left by a process that died. A background sub-agent outlives its turn; a
   * running turn's runs are its recovery's.
   */
  interruptIdleSubagentRuns(
    idleSince: Date,
    error: string
  ): Promise<{ chatId: string; turnId: string; toolUseId: string }[]>;
  /**
   * invariant: true when the run was still running and now ends interrupted
   * with `error`; false when it had finished already or is not there, and it is
   * left as it is.
   *
   * why: the loop that runs it reads the row between steps and stops when it is
   * no longer running.
   */
  stopSubagentRun(chatId: string, toolUseId: string, error: string): Promise<boolean>;
  getSubagentRunByCall(chatId: string, toolUseId: string): Promise<ChatSubagentRunRecord | null>;
  /**
   * invariant: those still running, and those that failed at or after
   * `failedSince`; oldest first by start, ties by tool_use id.
   */
  listBackgroundSubagentRuns(chatId: string, failedSince: Date): Promise<ChatBackgroundRunRecord[]>;
}
