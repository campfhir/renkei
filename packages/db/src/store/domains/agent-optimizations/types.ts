import type { Json } from '../../../db.types';

export interface AgentOptimizationRecord {
  id: string;
  agentId: string;
  ownerSubject: string;
  status: string;
  request: Json;
  result: Json | null;
  error: string | null;
  errorDetail: string | null;
  inputTokens: number;
  outputTokens: number;
  attempts: number;
  createdAt: Date;
  finishedAt: Date | null;
  appliedAt: Date | null;
}

export type OptimizationOutcome =
  | { status: 'succeeded'; result: Json; inputTokens: number; outputTokens: number }
  /** invariant: the error text and detail are stored as given; the caller bounds their length. */
  | { status: 'failed'; error: string; detail: string | null };

export interface AgentOptimizationStore {
  create(input: { ownerSubject: string; agentId: string; request: Json }): Promise<string>;
  find(ownerSubject: string, optimizationId: string): Promise<AgentOptimizationRecord | null>;
  /** invariant: whatever its status; the newest, ties by id. */
  latest(ownerSubject: string, agentId: string): Promise<AgentOptimizationRecord | null>;
  /** invariant: anyone's pass, not only the owner's; the newest, ties by id. */
  inFlight(agentId: string): Promise<{ id: string } | null>;
  /**
   * invariant: only a queued pass is claimed, and the attempt is counted; false
   * when it was not queued.
   */
  claim(optimizationId: string): Promise<boolean>;
  finish(optimizationId: string, outcome: OptimizationOutcome): Promise<void>;
  /** invariant: `draftId` joins the stored result (jsonb `||`), applied now. */
  markApplied(ownerSubject: string, optimizationId: string, draftId: string): Promise<void>;
  /** why: for a pass whose job could not be queued. */
  delete(optimizationId: string): Promise<void>;
  /** invariant: not scoped to an owner: it answers whoever asks. Null when the pass is gone. */
  ownerOf(optimizationId: string): Promise<{ ownerSubject: string; agentId: string } | null>;
  failStuck(updatedBefore: Date, error: string): Promise<number>;
  /** invariant: oldest first (ties by id), whatever their status. */
  pruneBefore(before: Date, limit: number): Promise<number>;
}
