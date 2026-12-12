/**
 * Agent knowledge notes, owner-side: the CRUD the agent page's Knowledge
 * panel uses to hand an agent reference material ("here's the escalation
 * policy — use it every run").
 *
 * Same rows the MCP note tools write (provider 'note', ref
 * `${ownerEmail}/${noteId}`), with `metadata.agentId` stamping which
 * agent's run context they load into and `authoredBy: 'user'` recording
 * that the OWNER wrote this one, not the agent. Ownership stays by
 * construction: every operation derives the ref from the owner's email,
 * and the agentId predicate keeps one agent's panel from touching
 * another's notes.
 *
 * Content reconstruction relies on NOTE_CHUNKING's zero overlap: chunks
 * concatenated in ref order ARE the original text, which is what makes an
 * edit box possible at all.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { contentEncryptionKey, revealContent } from '@renkei/crypto';
import { AGENT_NOTE_SCOPE } from '@renkei/agents/memory';
import { isOrganizationBot, ORGANIZATION_BOT_SUBJECT } from '@renkei/agents';
import { getIdentityEmail } from '@/lib/identity';
import {
  resolveEmbeddingProvider,
  ingestObjectChunks,
  deleteObjectChunks,
  noteRefId,
  NOTE_KNOWLEDGE_PROVIDER,
  NOTE_CHUNKING,
} from '@renkei/knowledge';

export const MAX_AGENT_NOTE_CHARS = 50_000;
export const MAX_AGENT_NOTE_TITLE_CHARS = 200;

/** The panel's create/update body — shared by both note routes. */
export function parseNotePayload(body: unknown): { title: string; content: string } | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const record: { title?: unknown; content?: unknown } = body;
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  const content = typeof record.content === 'string' ? record.content : '';
  if (!title || title.length > MAX_AGENT_NOTE_TITLE_CHARS) return null;
  if (!content || content.length > MAX_AGENT_NOTE_CHARS) return null;
  return { title, content };
}

export interface AgentNote {
  noteId: string;
  title: string;
  content: string;
  /** Search keywords stored with the note — inlined by its author, or extracted. */
  keywords: string[];
  authoredBy: 'user' | 'agent';
  sourceAt: string | null;
}

/**
 * Who supplies a note's keywords. `undefined` leaves it to the org's
 * keyword-enrichment policy (the knowledge panel — a person typed the
 * note); a list is the author's own (an agent over MCP is a model already,
 * so it inlines them rather than have the org's model asked again); null
 * stores none, which a later reindex may fill.
 */
export type NoteKeywords = readonly string[] | null | undefined;

export type AgentNoteError = 'DB_ERROR' | 'NOT_FOUND' | 'EMBEDDINGS_OFF' | 'EMBEDDING_FAILED';

function baseRefOf(refId: string): string {
  const hash = refId.indexOf('#');
  return hash > 0 ? refId.slice(0, hash) : refId;
}

/** Which knowledge chunks are this agent's notes: the note provider, with the membership scope. */
const NOTE_SCOPE = { provider: NOTE_KNOWLEDGE_PROVIDER, scope: AGENT_NOTE_SCOPE };

/** Every chunk of this agent's notes, ordered for rebuild. */
async function agentNoteChunks(agentId: string) {
  return getDataStore().agents.listNoteChunks(agentId, NOTE_SCOPE);
}

/** The agent's notes, newest first, content rebuilt from ordered chunks. */
export async function listAgentNotes(agentId: string): Promise<AgentNote[]> {
  const rows = await agentNoteChunks(agentId);
  const keyResult = contentEncryptionKey();
  const contentKey = keyResult.ok ? keyResult.val : null;
  const notes = new Map<string, AgentNote>();
  for (const row of rows) {
    // Each CHUNK is its own ciphertext — decrypt before concatenating.
    const content = revealContent(row.content, contentKey);
    const baseRef = baseRefOf(row.refId);
    const slash = baseRef.indexOf('/');
    const noteId = slash > 0 ? baseRef.slice(slash + 1) : baseRef;
    const existing = notes.get(noteId);
    if (existing) {
      // Chunks arrive in ref order (zero overlap), so appending rebuilds
      // the exact original.
      existing.content += content;
      continue;
    }
    const metadata: Record<string, unknown> =
      typeof row.metadata === 'object' && row.metadata !== null && !Array.isArray(row.metadata)
        ? { ...row.metadata }
        : {};
    notes.set(noteId, {
      noteId,
      title: typeof metadata.title === 'string' ? metadata.title : '(untitled)',
      content,
      keywords: Array.isArray(row.keywords)
        ? row.keywords.filter((keyword): keyword is string => typeof keyword === 'string')
        : [],
      authoredBy: metadata.authoredBy === 'agent' ? 'agent' : 'user',
      sourceAt: row.sourceAt ? new Date(row.sourceAt).toISOString() : null,
    });
  }
  return [...notes.values()].sort((a, b) => (b.sourceAt ?? '').localeCompare(a.sourceAt ?? ''));
}

/**
 * The owner segment a bot's notes are filed under: its owner's recorded
 * email, or null when none is on record.
 *
 * A bot the organization owns has no person behind it and so no email.
 * Its notes are filed under the organization's own subject instead, which
 * is no one's email: the note verifier admits a ref only to the person
 * whose email opens it, so these notes are in nobody's personal search
 * and reach a run the one way a bot's notes do, by the bot's id.
 */
export async function noteOwnerOf(ownerSubject: string): Promise<string | null> {
  if (isOrganizationBot(ownerSubject)) return ORGANIZATION_BOT_SUBJECT;
  const email = await getIdentityEmail(ownerSubject);
  return email.ok ? email.val : null;
}

/**
 * Create a note for the agent, embedded synchronously so the very next
 * run carries it. `ownerEmail` is the AGENT OWNER's recorded email — the
 * ref prefix the author-only verifier admits.
 */
export async function createAgentNote(input: {
  agentId: string;
  ownerEmail: string;
  title: string;
  content: string;
  keywords?: NoteKeywords;
}): Promise<{ noteId: string } | AgentNoteError> {
  const embedder = await resolveEmbeddingProvider();
  if (!embedder) return 'EMBEDDINGS_OFF';

  const noteId = randomUUID();
  const ingested = await ingestObjectChunks(
    embedder,
    {
      provider: NOTE_KNOWLEDGE_PROVIDER,
      refId: noteRefId(input.ownerEmail, noteId),
      content: input.content,
      metadata: {
        kind: 'note',
        title: input.title,
        authoredBy: 'user',
        agentId: input.agentId,
        // Membership, not provenance — see AGENT_NOTE_SCOPE. Written here
        // because this module IS the deliberate path (the knowledge panel
        // and agent_knowledge_write); knowledge_create_note is not.
        scope: AGENT_NOTE_SCOPE,
      },
      sourceAt: new Date().toISOString(),
    },
    { ...NOTE_CHUNKING, ...(input.keywords !== undefined ? { keywords: input.keywords } : {}) }
  );
  if (!ingested.ok) {
    return ingested.err.type === 'EMBEDDING_FAILED' ? 'EMBEDDING_FAILED' : 'DB_ERROR';
  }
  return { noteId };
}

/** The note must exist, belong to the owner, AND be this agent's. */
async function noteExists(agentId: string, refId: string): Promise<boolean> {
  return getDataStore().agents.noteExists(agentId, refId, NOTE_SCOPE);
}

/** Full replacement — the panel edits title and content together. */
export async function updateAgentNote(input: {
  agentId: string;
  ownerEmail: string;
  noteId: string;
  title: string;
  content: string;
  keywords?: NoteKeywords;
}): Promise<'OK' | AgentNoteError> {
  const refId = noteRefId(input.ownerEmail, input.noteId);
  if (!(await noteExists(input.agentId, refId))) return 'NOT_FOUND';

  const embedder = await resolveEmbeddingProvider();
  if (!embedder) return 'EMBEDDINGS_OFF';

  const ingested = await ingestObjectChunks(
    embedder,
    {
      provider: NOTE_KNOWLEDGE_PROVIDER,
      refId,
      content: input.content,
      // The panel's notes are user-authored by definition; an agent-written
      // note edited here becomes the owner's word.
      metadata: {
        kind: 'note',
        title: input.title,
        authoredBy: 'user',
        agentId: input.agentId,
        scope: AGENT_NOTE_SCOPE,
      },
      sourceAt: new Date().toISOString(),
    },
    { ...NOTE_CHUNKING, ...(input.keywords !== undefined ? { keywords: input.keywords } : {}) }
  );
  if (!ingested.ok) {
    return ingested.err.type === 'EMBEDDING_FAILED' ? 'EMBEDDING_FAILED' : 'DB_ERROR';
  }
  return 'OK';
}

/**
 * Fork one agent's knowledge notes onto another (the share-copy flow):
 * every note is re-authored under the RECIPIENT's email with fresh
 * noteIds and the target agent's stamp. Content is byte-identical, so the
 * stored EMBEDDINGS, lexical entries and keywords are reused verbatim — no
 * embedder, no model call, and the copy works even in orgs that later
 * switched knowledge off.
 *
 * Chunk suffixes survive via prefix replacement (the base ref embeds an
 * email + uuid, so the prefix cannot collide inside the ref). Memories are
 * deliberately NOT copied anywhere in the copy flow — notes are the
 * agent's reference material, memory is its lived history.
 */
export async function copyAgentNotes(input: {
  sourceAgentId: string;
  targetAgentId: string;
  targetOwnerEmail: string;
}): Promise<number> {
  const store = getDataStore().agents;
  const rows = await store.listNoteChunks(input.sourceAgentId, NOTE_SCOPE);
  const baseRefs = [...new Set(rows.map((row) => baseRefOf(row.refId)))];

  for (const oldBase of baseRefs) {
    // Every derived column rides along — the vector, the lexical entry
    // and the extracted keywords are all functions of content that is
    // byte-identical here, so copying them is exact and spares the
    // embedder and the model a second pass. Leaving any of them out would
    // hand the recipient a note that search can only half-find.
    await store.copyNoteChunks({
      provider: NOTE_KNOWLEDGE_PROVIDER,
      baseRef: oldBase,
      newBase: noteRefId(input.targetOwnerEmail, randomUUID()),
      targetAgentId: input.targetAgentId,
    });
  }
  return baseRefs.length;
}

export async function deleteAgentNote(input: {
  agentId: string;
  ownerEmail: string;
  noteId: string;
}): Promise<'OK' | AgentNoteError> {
  const refId = noteRefId(input.ownerEmail, input.noteId);
  if (!(await noteExists(input.agentId, refId))) return 'NOT_FOUND';
  const deleted = await deleteObjectChunks(NOTE_KNOWLEDGE_PROVIDER, refId);
  return deleted.ok ? 'OK' : 'DB_ERROR';
}

/**
 * Delete several notes, or every note this agent has.
 *
 * Reports per-note outcomes rather than failing the batch: with a
 * multi-select the useful answer is "these went, that one did not", and a
 * caller who deleted a note in another tab should not have the rest refused
 * on their behalf. NOT_FOUND is therefore counted, not raised.
 *
 * `all` re-reads the list rather than trusting ids from the client, so a
 * purge cannot be aimed at anything outside this agent.
 */
export async function deleteAgentNotes(input: {
  agentId: string;
  ownerEmail: string;
  noteIds?: string[];
  all?: boolean;
}): Promise<{ deleted: number; missing: number; failed: number }> {
  const ids = input.all
    ? (await listAgentNotes(input.agentId)).map((note) => note.noteId)
    : (input.noteIds ?? []);

  let deleted = 0;
  let missing = 0;
  let failed = 0;
  for (const noteId of ids) {
    const outcome = await deleteAgentNote({
      agentId: input.agentId,
      ownerEmail: input.ownerEmail,
      noteId,
    });
    if (outcome === 'OK') deleted += 1;
    else if (outcome === 'NOT_FOUND') missing += 1;
    else failed += 1;
  }
  return { deleted, missing, failed };
}
