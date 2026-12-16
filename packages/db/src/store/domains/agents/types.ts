import type { Json } from '../../../db.types';
import type { AgentSweepStore } from './sweep-types';

export interface AgentTriggerRecord {
  id: string;
  agentId: string;
  kind: string;
  eventSource: string | null;
  eventType: string | null;
  config: Json;
  enabled: boolean;
  nextRunAt: Date | null;
  lastFiredAt: Date | null;
  lastError: string | null;
  createdAt: Date;
}

/** invariant: triggers are oldest first (ties by id). */
export interface AgentRecord {
  id: string;
  ownerSubject: string;
  name: string;
  description: string | null;
  descriptionStatus: string;
  reviewNotes: Json | null;
  instructions: string;
  tools: Json;
  stepsVersion: number;
  llmModelId: string | null;
  enabled: boolean;
  guardrails: string | null;
  canAskQuestions: boolean;
  /**
   * invariant: the act tool names this agent's staged batches may carry
   * without waiting for its owner, the owner's "runs without asking" per tool.
   * Anything else waits; the organization's locked tools always wait.
   */
  allowedActions: string[];
  /**
   * invariant: the servers and orgs this agent is kept to, by connector key
   * (`mirth:<id>`, `salesforce:<org>`). A product with none named is left
   * whole; empty is every one its owner is connected to.
   */
  connectorInstances: string[];
  /**
   * invariant: ids of the other agents this one works with: a run is told who
   * they are and may hand one a task. An id whose agent is gone is skipped by
   * whoever reads the list.
   */
  teammates: string[];
  createdAt: Date;
  updatedAt: Date;
  triggers: AgentTriggerRecord[];
}

/** invariant: `tools` is stored as given (a JSON array). */
export interface AgentDefinitionValues {
  name: string;
  instructions: string;
  tools: string[];
  llmModelId: string | null;
  enabled: boolean;
  guardrails: string | null;
  canAskQuestions: boolean;

  allowedActions: string[];
  /** invariant: omitted is none named (see AgentRecord.connectorInstances). */
  connectorInstances?: string[];
  /** invariant: omitted is none (see AgentRecord.teammates). */
  teammates?: string[];
}

export interface AgentTriggerChanges {
  update: {
    id: string;
    eventSource: string | null;
    eventType: string | null;
    /** invariant: JSON text, canonical as the caller serialized it. */
    config: string;
    enabled: boolean;
    nextRunAt: Date | null;
  }[];
  insert: {
    id: string;
    kind: string;
    eventSource: string | null;
    eventType: string | null;
    config: string;
    enabled: boolean;
    nextRunAt: Date | null;
  }[];

  remove: string[];
}

/**
 * invariant: 'manage' is the owner's own view, editing included; 'ask' is
 * messaging the agent and no more.
 */
export type AgentGrantAccess = 'ask' | 'manage';

/**
 * invariant: what the agent does with a change that a task started by an 'ask'
 * person calls for. 'deny' never makes it, 'ask' waits for its owner, 'allow'
 * goes by its own permissions as if its owner had asked.
 */
export type AgentGrantChanges = 'deny' | 'ask' | 'allow';

export interface AgentActiveGrantRecord {
  id: string;
  ownerSubject: string;
  expiresAt: Date | null;
  access: AgentGrantAccess;
  changes: AgentGrantChanges;
}

export interface AgentGrantRecord {
  id: string;
  granteeSubject: string;
  granteeName: string | null;
  granteeEmail: string | null;
  expiresAt: Date | null;
  access: AgentGrantAccess;
  changes: AgentGrantChanges;
  createdAt: Date;
}

export interface AgentSharedWithRecord {
  agentId: string;
  ownerSubject: string;
  ownerName: string | null;
  ownerEmail: string | null;
  expiresAt: Date | null;
  access: AgentGrantAccess;
  changes: AgentGrantChanges;
}

/**
 * invariant: who a bot the organization owns is open to (migration 233): the
 * people named and the members of the groups named. Both lists are sorted.
 */
export interface AgentAudienceRecord {
  subjects: string[];
  groups: string[];
}

export interface AgentAdminRecord {
  id: string;
  name: string;
  ownerSubject: string;
  ownerEmail: string | null;
  enabled: boolean;
  description: string | null;
  descriptionStatus: string;
  /** invariant: the creation time of the newest run still retained. */
  lastRunAt: Date | null;
}

/** invariant: `content` is as stored (sealed or not). */
export interface AgentNoteChunkRecord {
  refId: string;
  metadata: Json;
  content: string;
  keywords: string[] | null;
  sourceAt: Date | null;
}

/** invariant: content is as stored, sealed under the owner's key. */
export interface AgentMemorySliceRecord {
  /** invariant: the owner's key opens the rows; null when the agent is gone. */
  ownerSubject: string | null;
  summary: { content: string; updatedAt: Date } | null;
  /** invariant: newest first, at most `maxEntries`. */
  entries: { id: string; content: string; createdAt: Date }[];
}

export type * from './sweep-types';

export interface AgentStore extends AgentSweepStore {
  /** invariant: newest first (ties by id). */
  list(ownerSubject: string): Promise<AgentRecord[]>;
  /**
   * invariant: with `ownerSubject`, someone else's id reads as missing.
   *
   * vendor: the id must be a uuid; Postgres refuses the cast otherwise
   * (22P02).
   */
  find(agentId: string, options?: { ownerSubject?: string }): Promise<AgentRecord | null>;
  /** invariant: by name (ties by id). */
  listNames(ownerSubject: string): Promise<{ id: string; name: string }[]>;
  /**
   * invariant: one entry per enabled `agent` trigger whose config names
   * `callerAgentId` as the caller, by agent name, then agent id, then trigger
   * id.
   */
  listChainedAfter(
    callerAgentId: string,
    ownerSubject: string
  ): Promise<{ id: string; name: string }[]>;
  /** invariant: `prefix` goes into a LIKE pattern as it is, so wildcards in it act. By name. */
  namesLike(prefix: string): Promise<string[]>;
  /**
   * invariant: a new definition starts with its description stale, at revision
   * 1. A name in use is NAME_TAKEN.
   */
  create(
    agent: { id: string; ownerSubject: string } & AgentDefinitionValues
  ): Promise<'CREATED' | 'NAME_TAKEN'>;
  /**
   * invariant: every rewrite bumps the revision. The description goes stale
   * unless `markDescriptionStale` is false.
   */
  update(
    ownerSubject: string,
    agentId: string,
    values: AgentDefinitionValues,
    options: { markDescriptionStale: boolean }
  ): Promise<'UPDATED' | 'NOT_FOUND' | 'NAME_TAKEN'>;
  /** invariant: runs, triggers and grants cascade; false when it was not theirs. */
  delete(ownerSubject: string, agentId: string): Promise<boolean>;

  saveDescription(
    agentId: string,
    outcome: { status: 'ok'; description: string; reviewNotes: Json } | { status: 'failed' }
  ): Promise<void>;

  markDescriptionStale(agentId: string): Promise<void>;
  /** invariant: the operator's switch, with no owner scope. Null when there is no such agent. */
  setEnabled(agentId: string, enabled: boolean): Promise<{ name: string } | null>;
  /** invariant: oldest first (ties by id). */
  listTriggers(agentId: string): Promise<AgentTriggerRecord[]>;
  /** invariant: the updates, inserts and deletes apply all or none. */
  applyTriggerChanges(agentId: string, changes: AgentTriggerChanges): Promise<void>;
  /** invariant: firing also clears the trigger's last error. */
  markTriggerFired(triggerId: string): Promise<void>;

  /** invariant: an expired grant admits nobody and reads as null. */
  findActiveGrant(agentId: string, granteeSubject: string): Promise<AgentActiveGrantRecord | null>;
  /**
   * invariant: one grant per person on an agent: a second rewrites the first's
   * expiry, kind and rule on changes.
   */
  upsertGrant(grant: {
    id: string;
    agentId: string;
    ownerSubject: string;
    granteeSubject: string;
    expiresAt: Date | null;
    access: AgentGrantAccess;
    changes: AgentGrantChanges;
  }): Promise<void>;
  /** invariant: expired ones included, oldest first (ties by id). */
  listGrants(agentId: string): Promise<AgentGrantRecord[]>;
  /** invariant: only the owner's own grant goes. Returns who it admitted, or null. */
  revokeGrant(
    ownerSubject: string,
    agentId: string,
    grantId: string
  ): Promise<{ granteeSubject: string } | null>;
  /** invariant: unexpired only, newest first (ties by id). */
  listSharedWith(granteeSubject: string): Promise<AgentSharedWithRecord[]>;
  /** invariant: unexpired only. */
  countActiveGrants(agentId: string): Promise<number>;

  /** invariant: null when that owner has no such agent. */
  findAudience(ownerSubject: string, agentId: string): Promise<AgentAudienceRecord | null>;
  /** invariant: false when that owner has no such agent. */
  setAudience(
    ownerSubject: string,
    agentId: string,
    audience: AgentAudienceRecord
  ): Promise<boolean>;
  /**
   * invariant: open to a person means named in `subjects`, or in a group the
   * agent names. By name, then id.
   */
  listOpenTo(
    ownerSubject: string,
    person: { subject: string; groups: readonly string[] }
  ): Promise<AgentRecord[]>;

  /** invariant: `ownerSubject` null is every agent. By name, then id. */
  listForAdmin(options: { ownerSubject: string | null }): Promise<AgentAdminRecord[]>;
  findForAdmin(agentId: string): Promise<AgentAdminRecord | null>;

  /**
   * invariant: only chunks of provider `provider` whose metadata agentId and
   * scope match, by ref id.
   */
  listNoteChunks(
    agentId: string,
    options: { provider: string; scope: string }
  ): Promise<AgentNoteChunkRecord[]>;
  /** invariant: one of the note's `#` chunks counts as the note. */
  noteExists(
    agentId: string,
    refId: string,
    options: { provider: string; scope: string }
  ): Promise<boolean>;
  /**
   * invariant: copies `baseRef` and `baseRef#…` under `newBase`, stamped with
   * the target agent; every derived column rides along. Returns how many
   * chunks were written.
   */
  copyNoteChunks(input: {
    provider: string;
    baseRef: string;
    newBase: string;
    targetAgentId: string;
  }): Promise<number>;

  /**
   * invariant: up to `maxEntries` entries, newest first (ties by id,
   * descending), and the summary row with them.
   */
  memorySlice(agentId: string, maxEntries: number): Promise<AgentMemorySliceRecord>;
  /** invariant: returns how many rows went. */
  clearMemory(agentId: string): Promise<number>;
  /** invariant: `content` arrives sealed. */
  addMemoryEntry(entry: {
    id: string;
    agentId: string;
    content: string;
    runId: string | null;
  }): Promise<void>;
  /**
   * invariant: an agent has one rolling summary, and `content` arrives sealed.
   * A replaced summary keeps its id and moves `updatedAt`; `id` is used only
   * to create.
   */
  saveMemorySummary(summary: { id: string; agentId: string; content: string }): Promise<void>;

  countMemory(agentId: string): Promise<{ entries: number; hasSummary: boolean }>;
  /** invariant: returns how many rows went (0 or 1). */
  deleteMemorySummary(agentId: string): Promise<number>;
  /**
   * invariant: the ids are well-formed uuids, which the caller filters.
   * Another agent's ids and the summary's id delete nothing. Returns the ids
   * that went, sorted.
   */
  deleteMemoryEntries(agentId: string, ids: readonly string[]): Promise<string[]>;
  /**
   * invariant: newest first by `sourceAt`, ties by ref id, at most `limit`.
   *
   * vendor: Postgres's DESC puts nulls first, so undated chunks lead.
   */
  recentNoteChunks(
    agentId: string,
    options: { provider: string; scope: string; limit: number }
  ): Promise<AgentNoteChunkRecord[]>;
  /** invariant: null when the agent is gone. */
  findRunSettings(agentId: string): Promise<AgentRunSettingsRecord | null>;
  /**
   * invariant: enabled agents whoever owns them, one entry per enabled `agent`
   * trigger whose config names `callerAgentId` as the caller, by trigger id.
   */
  listChainTargets(callerAgentId: string): Promise<AgentChainTargetRecord[]>;
  /**
   * invariant: only enabled triggers of `ownerSubject`'s enabled agents (ties
   * by trigger id).
   *
   * why: carries what a run needs from the agent, because the event fan-out
   * reads these on every event.
   */
  listEventTriggers(event: {
    source: string;
    type: string;
    ownerSubject: string;
  }): Promise<AgentEventTriggerRecord[]>;
  /** invariant: when the trigger last fired stays as it was. */
  markTriggerFailed(triggerId: string, error: string): Promise<void>;
}

export interface AgentRunSettingsRecord {
  name: string;
  enabled: boolean;
  guardrails: string | null;
  canAskQuestions: boolean;
  allowedActions: string[];
  connectorInstances: string[];
  teammates: string[];
}

export interface AgentChainTargetRecord {
  triggerId: string;
  agentId: string;
  ownerSubject: string;
  instructions: string;
  tools: Json;
  llmModelId: string | null;
}

export interface AgentEventTriggerRecord {
  triggerId: string;
  agentId: string;
  /** invariant: as stored (jsonb). */
  config: unknown;
  ownerSubject: string;
  instructions: string;
  /** invariant: as stored (jsonb). */
  tools: unknown;
  llmModelId: string | null;
}
