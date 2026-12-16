/**
 * security: ownership is structural. Every read and write is keyed by
 * (tenantId, ownerSubject), so someone else's agentId resolves to "not found"
 * rather than "forbidden" (the server-derived-authority rule the tenant
 * routes follow everywhere).
 *
 * why: trigger updates reconcile rather than replace. Rows the payload still
 * names (by id) are updated in place, which preserves an API trigger's key
 * hash and a schedule's fired-history across an unrelated edit. Replacing
 * wholesale would silently rotate every API key on every save.
 *
 * security: API trigger keys are minted here, returned once, and stored only
 * as SHA-256 digests (the mcp-token/log-ship pattern).
 */

import { randomUUID } from 'node:crypto';
import {
  getDataStore,
  type AgentRecord,
  type AgentTriggerChanges,
  type AgentTriggerRecord,
  type Json,
} from '@renkei/db';
import {
  blackoutPredicate,
  computeNextRunForSchedule,
  agentDefinitionOf,
  parseScheduleConfig,
  serializeScheduleConfig,
  normalizeMatchForEvent,
  triggerEventById,
  type BlackoutEntry,
  type TriggerDraft,
} from '@renkei/agents';
import { hashToken, generateSecret } from '@/lib/mcp-token';
import { isUuid } from '@/lib/uuid';
import { loadCalendarOptions } from '@/lib/schedule-calendars';

export interface TriggerPayload {
  /** invariant: present when the builder is editing an existing trigger row. */
  id?: string;
  draft: TriggerDraft;
  enabled: boolean;
}

export interface StoredTrigger {
  id: string;
  draft: TriggerDraft;
  enabled: boolean;
  lastFiredAt: string | null;
  lastError: string | null;
  nextRunAt: string | null;
  /** invariant: the last 4 chars of an API trigger's key, for display. */
  keyHint: string | null;
}

export interface StoredAgent {
  id: string;
  name: string;
  description: string | null;
  descriptionStatus: string;
  reviewNotes: Json | null;

  instructions: string;
  /** invariant: reads are called directly, acts are staged for acceptance. */
  tools: string[];
  /** why: counts saves, so run records can say which revision they ran. */
  revision: number;
  llmModelId: string | null;
  enabled: boolean;
  /**
   * invariant: the owner's standing rules, injected into every run's model
   * calls.
   */
  guardrails: string | null;

  canAskQuestions: boolean;
  /**
   * invariant: the actions it runs without asking its owner, where the org
   * allows it; anything else it stages waits, as does a tool the organization
   * locks.
   */
  allowedActions: string[];
  /**
   * invariant: the servers and orgs it is kept to, by connector key; empty is
   * every one its owner has.
   */
  connectorInstances: string[];
  /** invariant: the owner's other bots this one works with, by id. */
  teammates: string[];
  createdAt: string;
  updatedAt: string;
  triggers: StoredTrigger[];
}

/** invariant: a freshly minted API key is surfaced exactly once. */
export interface MintedApiKey {
  triggerId: string;
  key: string;
}

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

/**
 * why: the row's config is our own write, but it round-trips through jsonb,
 * so it is read defensively rather than trusting the cast.
 */
function draftOfRow(
  row: AgentTriggerRecord
): { draft: TriggerDraft; keyHint: string | null } | null {
  const config: {
    match?: unknown;
    callerAgentId?: unknown;
    inputs?: unknown;
    keyHint?: unknown;
  } =
    typeof row.config === 'object' && row.config !== null && !Array.isArray(row.config)
      ? row.config
      : {};
  switch (row.kind) {
    case 'event': {
      const eventId = `${row.eventSource}/${row.eventType}`;
      if (!triggerEventById(eventId)) return null;
      return {
        draft: {
          kind: 'event',
          eventId,
          // why: re-parsed, not cast. jsonb strips the type on the way out,
          // and a row written by an older deploy (or by hand) must not be
          // able to hand the builder a shape it will then write back
          // verbatim.
          match: normalizeMatchForEvent(eventId, config.match),
        },
        keyHint: null,
      };
    }
    case 'schedule': {
      // why: re-validated on the way out. jsonb strips the type, and a
      // malformed row is dropped rather than thrown on. parseScheduleConfig
      // also upgrades the pre-042 single-recurrence shape in place.
      const parsed = parseScheduleConfig(row.config);
      if (!parsed) return null;
      return { draft: { kind: 'schedule', ...parsed }, keyHint: null };
    }
    case 'agent': {
      if (typeof config.callerAgentId !== 'string') return null;
      return { draft: { kind: 'agent', callerAgentId: config.callerAgentId }, keyHint: null };
    }
    case 'api': {
      const inputs = Array.isArray(config.inputs) ? config.inputs : [];
      return {
        draft: {
          kind: 'api',
          inputs: inputs.flatMap((input: unknown) => {
            if (typeof input !== 'object' || input === null) return [];
            const entry: { name?: unknown; label?: unknown } = input;
            return typeof entry.name === 'string' && typeof entry.label === 'string'
              ? [{ name: entry.name, label: entry.label }]
              : [];
          }),
        },
        keyHint: typeof config.keyHint === 'string' ? config.keyHint : null,
      };
    }
    default:
      return null;
  }
}

function storedTriggers(rows: AgentTriggerRecord[]): StoredTrigger[] {
  return rows.flatMap((row) => {
    const parsed = draftOfRow(row);
    if (!parsed) return [];
    return [
      {
        id: row.id,
        draft: parsed.draft,
        enabled: row.enabled,
        lastFiredAt: iso(row.lastFiredAt),
        lastError: row.lastError,
        nextRunAt: iso(row.nextRunAt),
        keyHint: parsed.keyHint,
      },
    ];
  });
}

export function toStored(record: AgentRecord): StoredAgent {
  const definition = agentDefinitionOf(record);
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    descriptionStatus: record.descriptionStatus,
    reviewNotes: record.reviewNotes,
    instructions: definition.instructions,
    tools: definition.tools,
    revision: record.stepsVersion,
    llmModelId: record.llmModelId,
    enabled: record.enabled,
    guardrails: record.guardrails,
    canAskQuestions: record.canAskQuestions,
    allowedActions: record.allowedActions,
    connectorInstances: record.connectorInstances,
    teammates: record.teammates,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    triggers: storedTriggers(record.triggers),
  };
}

export async function listAgents(ownerSubject: string): Promise<StoredAgent[]> {
  return (await getDataStore().agents.list(ownerSubject)).map(toStored);
}

export async function getAgent(ownerSubject: string, agentId: string): Promise<StoredAgent | null> {
  // why: the id usually arrives from a URL; a malformed one (pasted link with
  // glued-on punctuation) is "no such agent", not a 22P02 turned 500.
  if (!isUuid(agentId)) return null;
  const record = await getDataStore().agents.find(agentId, { ownerSubject });
  return record ? toStored(record) : null;
}

/**
 * security: not an access check. The only legitimate callers are the access
 * resolver in access-grants.ts (which admits a viewer only through an
 * unexpired grant) and code that has already proven ownership. Routes go
 * through resolveAgentAccess, never through this.
 */
export async function getAgentWithOwner(
  agentId: string
): Promise<{ agent: StoredAgent; ownerSubject: string } | null> {
  if (!isUuid(agentId)) return null;
  const record = await getDataStore().agents.find(agentId);
  return record ? { agent: toStored(record), ownerSubject: record.ownerSubject } : null;
}

export async function listAgentNames(
  ownerSubject: string
): Promise<{ id: string; name: string }[]> {
  return getDataStore().agents.listNames(ownerSubject);
}

/**
 * invariant: matched as `prefix%` with LIKE, so the prefix's own wildcards
 * act.
 */
export async function agentNamesLike(prefix: string): Promise<string[]> {
  return getDataStore().agents.namesLike(prefix);
}

/**
 * invariant: the draft is a config plus the kind tag, but
 * serializeScheduleConfig must never see the tag or stray fields.
 */
function scheduleConfigOf(draft: Extract<TriggerDraft, { kind: 'schedule' }>) {
  const { kind: _kind, ...config } = draft;
  return config;
}

function rowFieldsOf(
  draft: TriggerDraft,
  existing?: { keyHash?: string; keyHint?: string },
  /**
   * invariant: the resolved org calendars, for schedule next_run_at
   * computation.
   */
  calendars?: ReadonlyMap<string, BlackoutEntry[]>
): {
  event_source: string | null;
  event_type: string | null;
  config: string;
  next_run_at: Date | null;
  mintedKey: string | null;
} {
  switch (draft.kind) {
    case 'event': {
      const event = triggerEventById(draft.eventId);
      return {
        event_source: event?.source ?? null,
        event_type: event?.type ?? null,
        // why: normalised on the way in too, so the stored form is canonical.
        // The fan-out compares against it on every inbound event and should
        // not be folding case or trimming entries in that hot path.
        config: JSON.stringify({ match: normalizeMatchForEvent(draft.eventId, draft.match) }),
        next_run_at: null,
        mintedKey: null,
      };
    }
    case 'schedule': {
      let config = scheduleConfigOf(draft);
      // security: a calendarId the tenant does not own resolves to nothing.
      // It is dropped rather than stored as a dangling (possibly
      // cross-tenant) reference.
      if (config.calendarId && !calendars?.has(config.calendarId)) {
        const { calendarId: _dropped, ...rest } = config;
        config = rest;
      }
      const calendarDates = config.calendarId ? (calendars?.get(config.calendarId) ?? []) : [];
      return {
        event_source: null,
        event_type: null,
        config: serializeScheduleConfig(config),
        next_run_at: computeNextRunForSchedule(
          config,
          new Date(),
          blackoutPredicate(calendarDates)
        ),
        mintedKey: null,
      };
    }
    case 'agent':
      return {
        event_source: null,
        event_type: null,
        config: JSON.stringify({ callerAgentId: draft.callerAgentId }),
        next_run_at: null,
        mintedKey: null,
      };
    case 'api': {
      // invariant: the existing key is kept across edits; one is minted only
      // for a new row.
      const key = existing?.keyHash ? null : generateSecret(32);
      const keyHash = existing?.keyHash ?? hashToken(key ?? '');
      const keyHint = existing?.keyHash ? (existing.keyHint ?? '') : (key ?? '').slice(-4);
      return {
        event_source: null,
        event_type: null,
        config: JSON.stringify({ inputs: draft.inputs, keyHash, keyHint }),
        next_run_at: null,
        mintedKey: key,
      };
    }
  }
}

/**
 * why: when the schedule config is unchanged by the save (compared
 * canonically) and the stored next_run_at is still in the future, the stored
 * value is preserved, as a key hash is. Recomputing on every save pushed a
 * daily schedule's next fire to tomorrow every time the agent was merely
 * renamed.
 */
async function reconcileTriggers(
  agentId: string,
  payloads: TriggerPayload[]
): Promise<MintedApiKey[]> {
  const store = getDataStore().agents;
  const existingRows = await store.listTriggers(agentId);
  const existingById = new Map(existingRows.map((row) => [row.id, row]));
  const keptIds = new Set<string>();
  const minted: MintedApiKey[] = [];
  const changes: AgentTriggerChanges = { update: [], insert: [], remove: [] };

  // security: the org's calendars are resolved once for the whole reconcile.
  // Schedule rows verify their calendarId against this tenant's set
  // (ownership by construction: a foreign id silently resolves to no
  // calendar) and fold the dates into next_run_at.
  const calendars = new Map<string, BlackoutEntry[]>();
  if (payloads.some((payload) => payload.draft.kind === 'schedule')) {
    for (const calendar of await scheduleCalendars()) calendars.set(calendar.id, calendar.dates);
  }

  for (const payload of payloads) {
    const existing = payload.id ? existingById.get(payload.id) : undefined;
    // security: a payload id that matches a different kind (or nothing) is
    // treated as a new trigger. Ids are the builder's bookkeeping, not user
    // input the server bends the rules for.
    const match = existing && existing.kind === payload.draft.kind ? existing : undefined;
    const existingConfig: { keyHash?: unknown; keyHint?: unknown } =
      match &&
      typeof match.config === 'object' &&
      match.config !== null &&
      !Array.isArray(match.config)
        ? match.config
        : {};
    const fields = rowFieldsOf(
      payload.draft,
      {
        keyHash: typeof existingConfig.keyHash === 'string' ? existingConfig.keyHash : undefined,
        keyHint: typeof existingConfig.keyHint === 'string' ? existingConfig.keyHint : undefined,
      },
      calendars
    );

    if (match) {
      keptIds.add(match.id);
      // invariant: the unchanged-schedule check compares what would be stored
      // against what is stored, both in canonical form.
      let nextRunAt = fields.next_run_at;
      if (payload.draft.kind === 'schedule' && match.nextRunAt) {
        const stored = parseScheduleConfig(match.config);
        if (
          stored &&
          serializeScheduleConfig(stored) === fields.config &&
          match.nextRunAt.getTime() > Date.now()
        ) {
          nextRunAt = match.nextRunAt;
        }
      }
      changes.update.push({
        id: match.id,
        eventSource: fields.event_source,
        eventType: fields.event_type,
        config: fields.config,
        enabled: payload.enabled,
        nextRunAt,
      });
    } else {
      const id = randomUUID();
      keptIds.add(id);
      changes.insert.push({
        id,
        kind: payload.draft.kind,
        eventSource: fields.event_source,
        eventType: fields.event_type,
        config: fields.config,
        enabled: payload.enabled,
        nextRunAt: fields.next_run_at,
      });
      if (fields.mintedKey) minted.push({ triggerId: id, key: fields.mintedKey });
    }
  }

  changes.remove = existingRows.filter((row) => !keptIds.has(row.id)).map((row) => row.id);
  await store.applyTriggerChanges(agentId, changes);
  return minted;
}

/**
 * why: the org's holiday calendars belong to the schedule-calendars area,
 * whose own loader reads them (loadCalendarOptions).
 */
async function scheduleCalendars(): Promise<{ id: string; dates: BlackoutEntry[] }[]> {
  return loadCalendarOptions();
}

export interface SaveAgentInput {
  name: string;
  instructions: string;
  tools: string[];
  triggers: TriggerPayload[];
  enabled: boolean;
  llmModelId: string | null;
  guardrails: string | null;
  canAskQuestions: boolean;
  allowedActions: string[];
  /** invariant: omitted is none named: every server and org its owner has. */
  connectorInstances?: string[];
  /** invariant: omitted is none: it works alone. */
  teammates?: string[];
}

export async function createAgent(
  ownerSubject: string,
  input: SaveAgentInput
): Promise<{ agentId: string; apiKeys: MintedApiKey[] } | 'NAME_TAKEN'> {
  const agentId = randomUUID();
  const created = await getDataStore().agents.create({
    id: agentId,
    ownerSubject,
    ...definitionOf(input),
  });
  if (created === 'NAME_TAKEN') return 'NAME_TAKEN';
  const apiKeys = await reconcileTriggers(agentId, input.triggers);
  return { agentId, apiKeys };
}

function definitionOf(input: SaveAgentInput) {
  return {
    name: input.name,
    instructions: input.instructions,
    tools: input.tools,
    llmModelId: input.llmModelId,
    enabled: input.enabled,
    guardrails: input.guardrails,
    canAskQuestions: input.canAskQuestions,
    allowedActions: input.allowedActions,
    connectorInstances: input.connectorInstances ?? [],
    teammates: input.teammates ?? [],
  };
}

export async function updateAgent(
  ownerSubject: string,
  agentId: string,
  input: SaveAgentInput,
  options: {
    /**
     * why: false when the save changed nothing the summary describes (an
     * on/off toggle), so the description stays as it is instead of going
     * stale and costing a model call.
     */
    markDescriptionStale?: boolean;
  } = {}
): Promise<{ apiKeys: MintedApiKey[] } | 'NOT_FOUND' | 'NAME_TAKEN'> {
  if (!isUuid(agentId)) return 'NOT_FOUND';
  const updated = await getDataStore().agents.update(ownerSubject, agentId, definitionOf(input), {
    markDescriptionStale: options.markDescriptionStale !== false,
  });
  if (updated !== 'UPDATED') return updated;
  const apiKeys = await reconcileTriggers(agentId, input.triggers);
  return { apiKeys };
}

export async function deleteAgent(ownerSubject: string, agentId: string): Promise<boolean> {
  if (!isUuid(agentId)) return false;
  // why: runs and steps cascade; triggers cascade. The FK graph is the
  // delete.
  return getDataStore().agents.delete(ownerSubject, agentId);
}

/** why: the description is advisory, so failures are the caller's to log. */
export async function saveDescription(
  agentId: string,
  outcome:
    | { status: 'ok'; description: string; reviewNotes: { issue: string; fix?: string }[] }
    | { status: 'failed' }
): Promise<void> {
  await getDataStore().agents.saveDescription(
    agentId,
    outcome.status === 'ok'
      ? {
          status: 'ok',
          description: outcome.description,
          reviewNotes: outcome.reviewNotes.map((note) =>
            note.fix === undefined ? { issue: note.issue } : { issue: note.issue, fix: note.fix }
          ),
        }
      : { status: 'failed' }
  );
}

/** why: a re-describe is about to run and clients poll for it. */
export async function markDescriptionStale(agentId: string): Promise<void> {
  await getDataStore().agents.markDescriptionStale(agentId);
}
