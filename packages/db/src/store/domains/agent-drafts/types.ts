import type { Json } from '../../../db.types';

export interface AgentDraftRecord {
  id: string;
  agentId: string | null;
  ownerSubject: string;
  status: string;
  request: Json;
  result: Json | null;
  error: string | null;
  errorDetail: string | null;
  attempts: number;
  createdAt: Date;
  finishedAt: Date | null;
  consumedAt: Date | null;
}

export type DraftOutcome =
  | { status: 'succeeded'; result: Json }
  /** invariant: the error text and detail are stored as given; the caller bounds their length. */
  | { status: 'failed'; error: string; detail: string | null };

export interface AgentDraftStore {
  /** invariant: a null `agentId` is a draft for a new agent. */
  create(input: { ownerSubject: string; agentId: string | null; request: Json }): Promise<string>;
  find(ownerSubject: string, draftId: string): Promise<AgentDraftRecord | null>;
  /**
   * invariant: only succeeded drafts not yet consumed; the newest, ties by id.
   * A null `agentId` reads a new agent's.
   */
  latestReady(ownerSubject: string, agentId: string | null): Promise<AgentDraftRecord | null>;
  consume(ownerSubject: string, draftId: string): Promise<void>;
  /**
   * invariant: only a queued draft is claimed, and the attempt is counted;
   * false when it was not queued.
   */
  claim(draftId: string): Promise<boolean>;
  finish(draftId: string, outcome: DraftOutcome): Promise<void>;
  /** why: for a draft whose job could not be queued. */
  delete(draftId: string): Promise<void>;
  /** invariant: not scoped to an owner: it answers whoever asks. Null when the draft is gone. */
  ownerOf(draftId: string): Promise<{ ownerSubject: string; agentId: string | null } | null>;
  failStuck(updatedBefore: Date, error: string): Promise<number>;
  /** invariant: oldest first (ties by id), whatever their status. */
  pruneBefore(before: Date, limit: number): Promise<number>;
}
