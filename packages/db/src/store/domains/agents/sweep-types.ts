/** invariant: memory contents stay as stored, sealed or not. The caller opens and seals them. */

import type { Json } from '../../../db.types';

export interface AgentMemoryCompactionCandidate {
  agentId: string;
  ownerSubject: string;
  /** invariant: counts entries, not the summary. */
  entries: number;
}

export interface AgentMemoryFoldSetRecord {
  /** invariant: newest first (ties by id, descending), after the newest `keepRecent`. */
  entries: { id: string; content: string; createdAt: Date }[];
  /** invariant: as stored; null when there is no summary yet. */
  summary: string | null;

  llmModelId: string | null;
}

export interface AgentPlaintextMemoryRecord {
  id: string;
  content: string;
  ownerSubject: string;
}

export interface AgentDueScheduleRecord {
  triggerId: string;
  agentId: string;
  config: Json;
  nextRunAt: Date;
  ownerSubject: string;
  instructions: string;
  tools: Json;
  llmModelId: string | null;
}

export interface AgentSweepStore {
  /**
   * invariant: only agents holding more than `threshold` entries, most entries
   * first (ties by agent id), at most `limit`.
   */
  memoryCompactionCandidates(
    threshold: number,
    limit: number
  ): Promise<AgentMemoryCompactionCandidate[]>;
  /**
   * invariant: the entries are those beyond the agent's newest `keepRecent`,
   * newest first (ties by id descending), at most `limit`. Null when there is
   * nothing to fold or the agent is gone.
   */
  memoryFoldSet(
    agentId: string,
    options: { keepRecent: number; limit: number }
  ): Promise<AgentMemoryFoldSetRecord | null>;
  /**
   * invariant: what stays is the agent's newest `keep`, newest first with ties
   * by id descending. Returns how many went.
   */
  trimMemoryEntries(agentId: string, keep: number): Promise<number>;
  /**
   * invariant: a row is plaintext when its content does not start with
   * `sealedPrefix`. Entries and summaries of every agent, by id, after
   * `afterId` when given, at most `limit`.
   */
  listPlaintextMemory(options: {
    afterId: string | null;
    sealedPrefix: string;
    limit: number;
  }): Promise<AgentPlaintextMemoryRecord[]>;
  /** invariant: writes only while the content is still `expected`; false otherwise. */
  replaceMemoryContent(id: string, expected: string, content: string): Promise<boolean>;

  /**
   * invariant: only enabled triggers of enabled agents, due at or before
   * `now`, soonest first (ties by trigger id), at most `limit`.
   */
  listDueScheduleTriggers(now: Date, limit: number): Promise<AgentDueScheduleRecord[]>;

  disableTrigger(triggerId: string, lastError: string): Promise<void>;
  /**
   * why: the optimistic lock between sweeps. The next run moves from
   * `observed` to `next` only while it is still `observed`; false means
   * another sweep won.
   */
  advanceScheduleTrigger(triggerId: string, observed: Date, next: Date): Promise<boolean>;
  /** invariant: null clears the last error. */
  setTriggerError(triggerId: string, lastError: string | null): Promise<void>;
}
