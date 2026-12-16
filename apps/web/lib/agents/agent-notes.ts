/**
 * invariant: these are the same rows the MCP note tools write (provider 'note',
 * ref `${ownerEmail}/${noteId}`), with `metadata.agentId` stamping which
 * agent's run context they load into and `authoredBy: 'user'` recording that
 * the owner wrote this one, not the agent.
 *
 * security: ownership stays by construction: every operation derives the ref
 * from the owner's email, and the agentId predicate keeps one agent's panel
 * from touching another's notes.
 *
 * invariant: content reconstruction relies on NOTE_CHUNKING's zero overlap:
 * chunks concatenated in ref order are the original text, which is what makes
 * an edit box possible at all.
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
  /**
   * invariant: search keywords stored with the note, inlined by its author or
   * extracted.
   */
  keywords: string[];
  authoredBy: 'user' | 'agent';
  sourceAt: string | null;
}

/**
 * invariant: `undefined` leaves the keywords to the org's keyword-enrichment
 * policy (the knowledge panel, where a person typed the note); a list is the
 * author's own; null stores none, which a later reindex may fill.
 *
 * why: an agent over MCP is a model already, so it inlines them rather than
 * have the org's model asked again.
 */
export type NoteKeywords = readonly string[] | null | undefined;

export type AgentNoteError = 'DB_ERROR' | 'NOT_FOUND' | 'EMBEDDINGS_OFF' | 'EMBEDDING_FAILED';

function baseRefOf(refId: string): string {
  const hash = refId.indexOf('#');
  return hash > 0 ? refId.slice(0, hash) : refId;
}

const NOTE_SCOPE = { provider: NOTE_KNOWLEDGE_PROVIDER, scope: AGENT_NOTE_SCOPE };

/** invariant: ordered for rebuild. */
async function agentNoteChunks(agentId: string) {
  return getDataStore().agents.listNoteChunks(agentId, NOTE_SCOPE);
}

/** invariant: newest first. */
export async function listAgentNotes(agentId: string): Promise<AgentNote[]> {
  const rows = await agentNoteChunks(agentId);
  const keyResult = contentEncryptionKey();
  const contentKey = keyResult.ok ? keyResult.val : null;
  const notes = new Map<string, AgentNote>();
  for (const row of rows) {
    // invariant: each chunk is its own ciphertext, so it is decrypted before
    // concatenating.
    const content = revealContent(row.content, contentKey);
    const baseRef = baseRefOf(row.refId);
    const slash = baseRef.indexOf('/');
    const noteId = slash > 0 ? baseRef.slice(slash + 1) : baseRef;
    const existing = notes.get(noteId);
    if (existing) {
      // invariant: chunks arrive in ref order (zero overlap), so appending
      // rebuilds the exact original.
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
 * invariant: null means no email is on record for the owner.
 *
 * security: a bot the organization owns has no person behind it and so no
 * email. Its notes are filed under the organization's own subject instead,
 * which is no one's email: the note verifier admits a ref only to the person
 * whose email opens it, so these notes are in nobody's personal search and
 * reach a run the one way a bot's notes do, by the bot's id.
 */
export async function noteOwnerOf(ownerSubject: string): Promise<string | null> {
  if (isOrganizationBot(ownerSubject)) return ORGANIZATION_BOT_SUBJECT;
  const email = await getIdentityEmail(ownerSubject);
  return email.ok ? email.val : null;
}

/**
 * why: embedded synchronously so the very next run carries the note.
 *
 * invariant: `ownerEmail` is the agent owner's recorded email, the ref prefix
 * the author-only verifier admits.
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
        // invariant: membership, not provenance (see AGENT_NOTE_SCOPE). Written
        // here because this module is the deliberate path (the knowledge panel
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

/** security: the note must exist, belong to the owner, and be this agent's. */
async function noteExists(agentId: string, refId: string): Promise<boolean> {
  return getDataStore().agents.noteExists(agentId, refId, NOTE_SCOPE);
}

/** why: full replacement, since the panel edits title and content together. */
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
      // invariant: the panel's notes are user-authored by definition; an
      // agent-written note edited here becomes the owner's word.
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
 * why: in the share-copy flow every note is re-authored under the recipient's
 * email with fresh noteIds and the target agent's stamp. Content is
 * byte-identical, so the stored embeddings, lexical entries and keywords are
 * reused verbatim: no embedder, no model call, and the copy works even in orgs
 * that later switched knowledge off.
 *
 * invariant: chunk suffixes survive via prefix replacement (the base ref embeds
 * an email and a uuid, so the prefix cannot collide inside the ref).
 *
 * why: memories are deliberately not copied anywhere in the copy flow. Notes
 * are the agent's reference material, memory is its lived history.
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
    // why: every derived column rides along. The vector, the lexical entry and
    // the extracted keywords are all functions of content that is byte-identical
    // here, so copying them is exact and spares the embedder and the model a
    // second pass. Leaving any of them out would hand the recipient a note that
    // search can only half-find.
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
 * why: reports per-note outcomes rather than failing the batch. With a
 * multi-select the useful answer is "these went, that one did not", and a
 * caller who deleted a note in another tab should not have the rest refused on
 * their behalf. NOT_FOUND is therefore counted, not raised.
 *
 * security: `all` re-reads the list rather than trusting ids from the client,
 * so a purge cannot be aimed at anything outside this agent.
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
