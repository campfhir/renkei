/**
 * why: compaction lives in the agents worker, because it needs the agent's
 * LLM. What is here is shared by the engine, the sweep, and the
 * owner-facing web views.
 *
 * security: content is SEALED. Every entry and the summary are `uenc1:`
 * envelopes under the agent owner's automation key
 * (docs/delegate-key-design.md), sealed and opened by the delegate. It is
 * the key the owner's agent runs and connector credentials live under, so
 * a run reads its memory unattended while a database copy shows nothing of
 * what the agent remembered. Nothing new is ever written in the clear.
 *
 * why: a row still in plaintext, from before sealing, is read as it is
 * until the rekey sweep (`pnpm --filter @renkei/worker-agents
 * rekey-agent-memories`) has moved it, so nothing goes dark on deploy.
 *
 * invariant: whatever the table holds, a prompt receives at most
 * MEMORY_INJECT_MAX_CHARS (renderAgentMemory): summary first (the
 * compacted long tail), then the newest entries that fit, oldest-to-newest
 * so the model reads them as a timeline. Compaction improves how much
 * history that budget can EXPRESS; it is never what keeps the prompt small.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { contentEncryptionKey, isUserSealed, revealContent } from '@renkei/crypto';
import { delegateClient, type KeyOpError } from '@renkei/delegate-client';
import { keepsItsOwnNotes } from './organization-bot';

/** why: a note, not a document. */
export const MEMORY_ENTRY_MAX_CHARS = 500;
/** invariant: enforced at compaction time. */
export const MEMORY_SUMMARY_MAX_CHARS = 3_000;
/** invariant: the total, summary plus entries. */
export const MEMORY_INJECT_MAX_CHARS = 4_000;

export const MEMORY_INJECT_MAX_ENTRIES = 40;
/**
 * invariant: beyond this many entries the agent is overdue for compaction.
 *
 * why: beyond MEMORY_HARD_CAP the sweep trims oldest entries mechanically.
 * Compaction kept failing, and bounded storage beats unbounded fidelity.
 */
export const MEMORY_COMPACT_THRESHOLD = 40;
export const MEMORY_KEEP_RECENT = 20;
export const MEMORY_HARD_CAP = 300;

export interface AgentMemoryEntry {
  id: string;
  content: string;
  createdAt: Date;
}

export interface AgentMemory {
  summary: string | null;
  /** invariant: when the summary was last compacted; null without a summary. */
  summaryUpdatedAt: Date | null;
  /** invariant: newest first, as read; renderers reverse for chronology. */
  entries: AgentMemoryEntry[];
  /**
   * invariant: set when the owner's key is not available to open the sealed
   * rows (not delegated, not enrolled, the delegate down). Then `summary` is
   * null and `entries` empty, and a view says why instead of showing nothing.
   */
  unavailable: KeyOpError | null;
}

/** why: the memory is sealed under the owner's automation key. */
async function ownerSubjectOf(agentId: string): Promise<string | null> {
  const agent = await getDataStore().agents.find(agentId);
  return agent?.ownerSubject ?? null;
}

/**
 * why: fails as a whole when the owner's key is not available. A memory
 * half read would be a memory the run acts on without knowing it is
 * partial.
 *
 * invariant: one delegate call. A plaintext row (pre-sealing) passes as it
 * is.
 */
async function openContents(
  ownerSubject: string,
  stored: string[]
): Promise<{ ok: true; contents: string[] } | { ok: false; reason: KeyOpError }> {
  const sealedIndexes = stored.flatMap((value, index) => (isUserSealed(value) ? [index] : []));
  if (sealedIndexes.length === 0) return { ok: true, contents: stored };
  const opened = await delegateClient().openForSubject(
    ownerSubject,
    sealedIndexes.map((index) => stored[index])
  );
  if (!opened.ok) return { ok: false, reason: opened.err.type };
  const contents = [...stored];
  sealedIndexes.forEach((index, position) => {
    const plaintext = opened.val[position];
    if (plaintext === null || plaintext === undefined) {
      contents[index] = '[memory entry unavailable: it did not open under the owner\u2019s key]';
    } else {
      contents[index] = plaintext;
    }
  });
  return { ok: true, contents };
}

async function sealContent(
  ownerSubject: string,
  content: string
): Promise<{ ok: true; sealed: string } | { ok: false; reason: KeyOpError }> {
  const sealed = await delegateClient().sealForSubject(ownerSubject, [content], 'automation');
  if (!sealed.ok) return { ok: false, reason: sealed.err.type };
  return { ok: true, sealed: sealed.val[0] };
}

const NO_MEMORY: AgentMemory = {
  summary: null,
  summaryUpdatedAt: null,
  entries: [],
  unavailable: null,
};

/** why: entry ids are uuids; see forgetAgentMemory for why the shape matters. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export async function readAgentMemory(
  agentId: string,
  limits: { maxEntries?: number } = {}
): Promise<AgentMemory> {
  const maxEntries = limits.maxEntries ?? MEMORY_INJECT_MAX_ENTRIES;
  // why: the summary sorts by its last-compaction time and may fall outside
  // the newest-N window once entries pile up, so the slice fetches it either
  // way.
  const slice = await getDataStore().agents.memorySlice(agentId, maxEntries);
  const summaryRow = slice.summary;
  const entryRows = slice.entries;
  if (summaryRow === null && entryRows.length === 0) return { ...NO_MEMORY };

  const owner = slice.ownerSubject;
  if (owner === null) return { ...NO_MEMORY, unavailable: 'NO_USER_KEY' };
  const opened = await openContents(owner, [
    ...(summaryRow ? [summaryRow.content] : []),
    ...entryRows.map((row) => row.content),
  ]);
  if (!opened.ok) return { ...NO_MEMORY, unavailable: opened.reason };
  const offset = summaryRow ? 1 : 0;
  return {
    summary: summaryRow ? opened.contents[0] : null,
    summaryUpdatedAt: summaryRow ? summaryRow.updatedAt : null,
    entries: entryRows.map((row, index) => ({
      id: row.id,
      content: opened.contents[index + offset],
      createdAt: row.createdAt,
    })),
    unavailable: null,
  };
}

/**
 * invariant: throws on database failure so tests can see it; best-effort
 * callers swallow their own errors.
 *
 * why: content is clipped to the entry ceiling, because memory is notes,
 * never payloads.
 *
 * why: an entry identical to one the agent already holds is not written
 * again (`inserted: false`). A step that remembers the same fact on every
 * run would otherwise fill the prompt budget with one line repeated. A
 * plain select-before-insert rather than a unique index, because existing
 * tables already hold duplicates and the only race, two concurrent runs
 * remembering the same thing, is benign and folded by compaction.
 */
export async function appendAgentMemory(input: {
  agentId: string;
  content: string;
  runId?: string;
}): Promise<{ inserted: boolean }> {
  const content = clip(input.content.trim(), MEMORY_ENTRY_MAX_CHARS);
  if (!content) return { inserted: false };
  const owner = await ownerSubjectOf(input.agentId);
  if (owner === null) return { inserted: false };
  // security: an organization's bot keeps nothing of its own accord: what it
  // learned working for one person is not read back to the next.
  if (!keepsItsOwnNotes(owner)) return { inserted: false };
  // why: the duplicate check reads the agent's entries back through the
  // owner's key. Two seals of one text differ byte for byte, so equality has
  // to be judged on the plaintext. Bounded by MEMORY_HARD_CAP, one delegate
  // call.
  const existing = await readAgentMemory(input.agentId, { maxEntries: MEMORY_HARD_CAP });
  if (existing.unavailable !== null) return { inserted: false };
  if (existing.entries.some((entry) => entry.content === content)) return { inserted: false };
  const sealed = await sealContent(owner, content);
  if (!sealed.ok) return { inserted: false };
  await getDataStore().agents.addMemoryEntry({
    id: randomUUID(),
    agentId: input.agentId,
    content: sealed.sealed,
    runId: input.runId ?? null,
  });
  return { inserted: true };
}

export async function writeAgentMemorySummary(agentId: string, content: string): Promise<void> {
  const clipped = clip(content.trim(), MEMORY_SUMMARY_MAX_CHARS);
  const owner = await ownerSubjectOf(agentId);
  if (owner === null) throw new Error('bot not found: no owner to seal the summary for');
  const sealed = await sealContent(owner, clipped);
  if (!sealed.ok) throw new Error(`memory summary could not be sealed: ${sealed.reason}`);
  await getDataStore().agents.saveMemorySummary({
    id: randomUUID(),
    agentId,
    content: sealed.sealed,
  });
}

/**
 * why: for the compaction sweep, which reads the rows it is about to fold
 * directly. A key that is not available fails the batch, and the sweep
 * tries again next pass.
 */
export async function openAgentMemoryContents(
  ownerSubject: string,
  stored: string[]
): Promise<{ ok: true; contents: string[] } | { ok: false; reason: KeyOpError }> {
  return openContents(ownerSubject, stored);
}

/**
 * why: provenance and membership used to be the same field.
 * `knowledge_create_note` stamps `agentId` whenever an agent calls it,
 * reasonable as provenance ("this org note was written by that agent"),
 * and the injection query read the same field as "inject this into that
 * agent's every run". So a step whose tool was knowledge_create_note
 * silently and permanently grew its own agent's prompt, which nobody chose.
 *
 * invariant: `scope` says membership and nothing else. Only the deliberate
 * paths set it: the knowledge panel and agent_knowledge_write, both via
 * apps/web/lib/agents/agent-notes.ts.
 */
export const AGENT_NOTE_SCOPE = 'agent';

export const AGENT_NOTES_INJECT_MAX_CHARS = 3_000;
/** invariant: at or under this, a note's whole body rides the index. */
const SHORT_NOTE_CHARS = 160;
/**
 * why: bodies used to be injected, ten notes clipped to 400 characters
 * each. That fails quietly as knowledge grows: the ten are chosen by
 * recency, so an agent with sixty notes silently gets whichever were
 * written last rather than whichever matter, and the run has no way to
 * know the rest exist.
 *
 * why: titles and ids are a fraction of the size, so five times as many
 * fit the same budget, and the run can see EVERYTHING it holds and fetch
 * what it needs with agent_knowledge_list. An index that names all sixty
 * beats ten arbitrary bodies.
 */
export const AGENT_NOTES_INJECT_MAX_NOTES = 50;

/**
 * why: distinct from memory on purpose. Memory is what steps chose to
 * remember through finish_step, one line at a time (auto-compacted); notes
 * are what the agent DELIBERATELY wrote down and can rewrite through the
 * knowledge tools.
 *
 * why: a plain select, no embedder, so agents get their notes even in orgs
 * where semantic search is off.
 *
 * invariant: chunk rows collapse to one note each. The first chunk wins,
 * which carries the opening of the content.
 */
export async function renderAgentKnowledgeNotes(agentId: string): Promise<string> {
  const keyResult = contentEncryptionKey();
  const contentKey = keyResult.ok ? keyResult.val : null;
  const rows = (
    await getDataStore().agents.recentNoteChunks(agentId, {
      provider: 'note',
      scope: AGENT_NOTE_SCOPE,
      limit: AGENT_NOTES_INJECT_MAX_NOTES * 4,
    })
  ).map((chunk) => ({ ref_id: chunk.refId, metadata: chunk.metadata, content: chunk.content }));

  const lines: string[] = [];
  let spent = 0;
  const seen = new Set<string>();
  for (const row of rows) {
    const hash = row.ref_id.indexOf('#');
    const baseRef = hash > 0 ? row.ref_id.slice(0, hash) : row.ref_id;
    if (seen.has(baseRef)) continue;
    seen.add(baseRef);
    if (seen.size > AGENT_NOTES_INJECT_MAX_NOTES) break;
    const metadata: Record<string, unknown> =
      typeof row.metadata === 'object' && row.metadata !== null && !Array.isArray(row.metadata)
        ? { ...row.metadata }
        : {};
    const title = typeof metadata.title === 'string' ? metadata.title : '(untitled)';
    const slash = baseRef.indexOf('/');
    const noteId = slash > 0 ? baseRef.slice(slash + 1) : baseRef;
    // why: an index line says what the note is and how to fetch it, not what
    // it says. A short note still carries a preview, because for those the
    // preview IS the note and a second call to read forty characters is pure
    // latency.
    const body = revealContent(row.content, contentKey);
    const preview = body.length <= SHORT_NOTE_CHARS ? `: ${body}` : '';
    const line = `- ${title} [noteId ${noteId}]${preview}`;
    if (spent + line.length + 1 > AGENT_NOTES_INJECT_MAX_CHARS) break;
    lines.push(line);
    spent += line.length + 1;
  }
  return lines.join('\n');
}

export function renderAgentMemory(memory: AgentMemory): string {
  const lines: string[] = [];
  let spent = 0;
  const push = (line: string): boolean => {
    if (spent + line.length + 1 > MEMORY_INJECT_MAX_CHARS) return false;
    lines.push(line);
    spent += line.length + 1;
    return true;
  };

  if (memory.summary) push(clip(memory.summary, MEMORY_SUMMARY_MAX_CHARS));

  const kept: string[] = [];
  for (const entry of memory.entries) {
    const line = `- [${entry.createdAt.toISOString().slice(0, 16).replace('T', ' ')}] ${entry.content}`;
    if (spent + line.length + 1 > MEMORY_INJECT_MAX_CHARS) break;
    kept.push(line);
    spent += line.length + 1;
  }
  if (kept.length > 0) {
    lines.push(...kept.reverse());
  }
  return lines.join('\n');
}

/**
 * why: the numbers a "forget everything?" dry run needs, without reading
 * any of it back. readAgentMemory would answer the entry question too, but
 * only up to its own limit, and a confirmation that says "40 entries" when
 * there are 300 is worse than no confirmation at all.
 */
export async function countAgentMemory(
  agentId: string
): Promise<{ entries: number; hasSummary: boolean }> {
  return getDataStore().agents.countMemory(agentId);
}

export type AgentMemoryTarget =
  /** invariant: entries and the rolling summary. */
  | { kind: 'all' }
  /** invariant: the rolling summary only; entries stay. */
  | { kind: 'summary' }
  /** invariant: by the ids readAgentMemory returns. */
  | { kind: 'entries'; entryIds: string[] };

export interface AgentMemoryForgetResult {
  entriesDeleted: number;
  summaryCleared: boolean;
  /** invariant: ids that matched no entry of this agent; reported, never fatal. */
  missingIds: string[];
}

/**
 * security: the delete is scoped to the agent, so an id belonging to
 * another agent matches nothing and comes back in `missingIds`. Callers
 * report that rather than failing, the same posture as the note tools,
 * where one bad id does not void the rest.
 *
 * why: deleting is deliberately DUMB: no tombstone, no summary rewrite.
 * The summary is compaction's output, so dropping entries it already
 * folded in leaves those facts in the summary; a caller that wants a
 * genuinely clean slate passes { kind: 'all' }.
 */
export async function forgetAgentMemory(
  agentId: string,
  target: AgentMemoryTarget
): Promise<AgentMemoryForgetResult> {
  if (target.kind === 'all') {
    const before = await countAgentMemory(agentId);
    await getDataStore().agents.clearMemory(agentId);
    return {
      entriesDeleted: before.entries,
      summaryCleared: before.hasSummary,
      missingIds: [],
    };
  }

  if (target.kind === 'summary') {
    const deleted = await getDataStore().agents.deleteMemorySummary(agentId);
    return {
      entriesDeleted: 0,
      summaryCleared: deleted > 0,
      missingIds: [],
    };
  }

  const ids = [...new Set(target.entryIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return { entriesDeleted: 0, summaryCleared: false, missingIds: [] };

  // vendor: `id` is a uuid column, so Postgres answers a 22P02 for the cast
  // and ONE typo'd id would take the whole batch down. Shape-checking here
  // makes a malformed id what it actually is: an id that matches nothing.
  const wellFormed = ids.filter((id) => UUID_RE.test(id));
  const malformed = ids.filter((id) => !UUID_RE.test(id));
  if (wellFormed.length === 0) {
    return { entriesDeleted: 0, summaryCleared: false, missingIds: malformed };
  }

  const foundIds = await getDataStore().agents.deleteMemoryEntries(agentId, wellFormed);
  const foundSet = new Set(foundIds);
  return {
    entriesDeleted: foundIds.length,
    summaryCleared: false,
    // why: original order, so a caller's report reads back in the order it asked.
    missingIds: ids.filter((id) => !foundSet.has(id)),
  };
}
