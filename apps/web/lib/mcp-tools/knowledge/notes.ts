/**
 * security: every tool derives the ref from the caller's recorded email
 * plus a noteId; there is no provider or ref argument. So pipeline-ingested
 * knowledge (jira, confluence, microsoft, webex, zoom) is unreachable, and
 * so is any other author's note. Nothing here checks "may I touch this
 * row": the row that could be touched is always the caller's own. The note
 * verifier admits exactly the ref-prefix owner, so a note never travels
 * further than the person who wrote it (or whose agent wrote it; agents act
 * as their owner).
 *
 * why: writes embed synchronously (resolveEmbeddingProvider + ingest). The
 * caller, often an agent mid-run, needs to know the note is searchable now,
 * and needs the error if it is not. The embedding queue exists for
 * webhook-volume ingest; a note is one small object.
 *
 * invariant: registration does no I/O (the registry's contract); all work
 * happens inside handlers.
 */

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getDataStore } from '@renkei/db';
import { contentEncryptionKey, revealContent } from '@renkei/crypto';
import {
  resolveEmbeddingProvider,
  ingestObjectChunks,
  deleteObjectChunks,
  noteRefId,
  NOTE_KNOWLEDGE_PROVIDER,
  NOTE_CHUNKING,
  LEXICAL_CONFIG,
  normalizeKeywords,
} from '@renkei/knowledge';
import { keywordsFieldSchema, type MCPToolContext, callerFields } from '../common';
import { logger } from '@/lib/logger';

/** why: generous for notes, far below anything that would strain the embedder. */
const MAX_NOTE_CHARS = 50_000;
const MAX_TITLE_CHARS = 200;

function textResult(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}

function errText(text: string) {
  return { content: [{ type: 'text' as const, text }], isError: true as const };
}

const NO_EMAIL =
  'Renkei has no email on record for your identity, so your notes cannot be ' +
  'addressed. Sign in to Renkei again to refresh it.';

/** example: `owner/noteId` and `owner/noteId#0002` both give `noteId`. */
function noteIdOfRefId(refId: string, ownerEmail: string): string {
  const bare = refId.slice(ownerEmail.length + 1);
  const hash = bare.indexOf('#');
  return hash > 0 ? bare.slice(0, hash) : bare;
}

async function findNoteChunk(
  refId: string
): Promise<{ metadata: unknown; keywords: unknown } | null | 'DB_ERROR'> {
  try {
    const [first] = await getDataStore().knowledgeChunks.objectChunks(
      NOTE_KNOWLEDGE_PROVIDER,
      refId
    );
    return first ? { metadata: first.metadata, keywords: first.keywords } : null;
  } catch (error) {
    logger.error(
      'the stored note {refId} could not be read from the knowledge store, so the tool answered with a database error: {error}',
      {
        component: 'mcp/knowledge',
        refId,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return 'DB_ERROR';
  }
}

/** why: the shape is validated by zod; this only narrows the type. */
function keywordList(value: readonly unknown[]): string[] {
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function storedKeywords(chunk: { keywords?: unknown }): string[] | null {
  return Array.isArray(chunk.keywords)
    ? chunk.keywords.filter((entry): entry is string => typeof entry === 'string')
    : null;
}

export function registerKnowledgeNoteTools(server: McpServer, context: MCPToolContext): void {
  server.registerTool(
    'knowledge_create_note',
    {
      title: 'Knowledge · Act — Create a personal note',
      description:
        'Persist a note into your own knowledge. Notes are private to you: only you (and ' +
        'bots running on your behalf) can find them via search_knowledge, under the ' +
        '`notes` source. Returns the noteId for later updates.',
      // why: this writes to Renkei's own index, never to a provider, but it is a
      // write, so readOnlyHint is false and org read-only mode disables it.
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        title: z.string().min(1).max(MAX_TITLE_CHARS).describe('Short human title for the note'),
        content: z.string().min(1).max(MAX_NOTE_CHARS).describe('The note body (plain text)'),
        keywords: keywordsFieldSchema(
          'Up to 20 search keywords/phrases: proper nouns, identifiers, specific topic ' +
            'phrases of 1–4 words. Indexed above the body for keyword matching — supply ' +
            'them; you are the model, so no other model is asked.'
        ),
      }),
    },
    async (args: Record<string, unknown>) => {
      const userEmail = context.userEmail;
      if (!userEmail) return errText(NO_EMAIL);
      const title = typeof args.title === 'string' ? args.title.trim() : '';
      const content = typeof args.content === 'string' ? args.content : '';
      if (!title || !content) return errText('Both title and content are required.');
      // why: an MCP caller is a model: its own keywords or none, never a second
      // model call. Omitted stores none, which a reindex may fill later.
      const keywords = Array.isArray(args.keywords) ? keywordList(args.keywords) : null;

      const embedder = await resolveEmbeddingProvider();
      if (!embedder) {
        return errText('The knowledge layer is not configured for this organization.');
      }

      const noteId = randomUUID();
      const ingested = await ingestObjectChunks(
        embedder,
        {
          provider: NOTE_KNOWLEDGE_PROVIDER,
          refId: noteRefId(userEmail, noteId),
          content,
          metadata: {
            kind: 'note',
            title,
            // invariant: provenance only. This must not set `scope`, which is what
            // makes a note part of an agent's injected knowledge (see
            // AGENT_NOTE_SCOPE). It used to, by sharing one field for both meanings, so
            // a step whose tool was this one silently and permanently grew its own
            // agent's prompt, which nobody chose. Agent knowledge is written on
            // purpose, through the knowledge panel or agent_knowledge_write.
            authoredBy: context.agent ? 'agent' : 'user',
            ...(context.agent ? { agentId: context.agent.agentId } : {}),
          },
          // why: a note's own date is its last edit, which is what recency browse and
          // date filters should sort it by.
          sourceAt: new Date().toISOString(),
        },
        { ...NOTE_CHUNKING, keywords }
      );
      if (!ingested.ok) {
        return errText(
          ingested.err.type === 'EMBEDDING_FAILED'
            ? 'The embedding provider could not process the note; nothing was saved.'
            : 'The knowledge store could not be written.'
        );
      }

      logger.info('{caller} saved the note "{title}"', {
        component: 'mcp/tool',
        ...callerFields(context),
        noteId,
        title,
        authoredBy: context.agent ? 'agent' : 'user',
      });
      return textResult(`Note saved. noteId: ${noteId}`);
    }
  );

  server.registerTool(
    'knowledge_update_note',
    {
      title: 'Knowledge · Act — Update a personal note',
      description:
        'Update the title and/or content of one of YOUR notes (created with ' +
        'knowledge_create_note). Notes ingested from connected tools cannot be modified.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        noteId: z.string().min(1).describe('The noteId returned by knowledge_create_note'),
        title: z.string().min(1).max(MAX_TITLE_CHARS).optional().describe('New title'),
        keywords: keywordsFieldSchema(
          'Replacement search keywords/phrases (up to 20); omitted keeps the current ones'
        ),
        content: z.string().min(1).max(MAX_NOTE_CHARS).optional().describe('New body'),
      }),
    },
    async (args: Record<string, unknown>) => {
      const userEmail = context.userEmail;
      if (!userEmail) return errText(NO_EMAIL);
      const noteId = typeof args.noteId === 'string' ? args.noteId.trim() : '';
      if (!noteId) return errText('noteId is required.');
      const title = typeof args.title === 'string' ? args.title.trim() : undefined;
      const content = typeof args.content === 'string' ? args.content : undefined;
      const keywords = Array.isArray(args.keywords) ? keywordList(args.keywords) : undefined;
      if (title === undefined && content === undefined && keywords === undefined) {
        return errText('Nothing to update — pass a new title, content, keywords, or any of them.');
      }

      const refId = noteRefId(userEmail, noteId);
      const existing = await findNoteChunk(refId);
      if (existing === 'DB_ERROR') return errText('Database unavailable.');
      if (!existing) return errText(`No note of yours has id ${noteId}.`);
      const existingMeta: Record<string, unknown> =
        typeof existing.metadata === 'object' &&
        existing.metadata !== null &&
        !Array.isArray(existing.metadata)
          ? { ...existing.metadata }
          : {};

      if (content === undefined) {
        // why: a title or keywords change rewrites in place across the note's
        // chunks. Re-chunking from stored chunks would be lossy (overlap regions),
        // and the embedding keys off content, which is unchanged. The lexical
        // entry is rebuilt from the row's own decrypted text so the new title and
        // keywords rank in keyword search immediately.
        const keyResult = contentEncryptionKey();
        if (!keyResult.ok) return errText('The knowledge store could not be written.');
        const chunksStore = getDataStore().knowledgeChunks;
        const chunks = await chunksStore.objectChunks(NOTE_KNOWLEDGE_PROVIDER, refId);
        const newTitle =
          title ?? (typeof existingMeta.title === 'string' ? existingMeta.title : '');
        for (const chunk of chunks) {
          const stored = Array.isArray(chunk.keywords)
            ? chunk.keywords.filter((k): k is string => typeof k === 'string')
            : null;
          const nextKeywords = keywords !== undefined ? normalizeKeywords(keywords) : stored;
          const text = revealContent(chunk.content, keyResult.val);
          await chunksStore.rewriteChunk(chunk.id, {
            ...(title !== undefined ? { title } : {}),
            keywords: nextKeywords,
            lexical: { config: LEXICAL_CONFIG, title: newTitle, keywords: nextKeywords, text },
          });
        }
        return textResult(title !== undefined ? 'Note title updated.' : 'Note keywords updated.');
      }

      const embedder = await resolveEmbeddingProvider();
      if (!embedder) {
        return errText('The knowledge layer is not configured for this organization.');
      }
      // why: chunk and chunkCount are re-derived by the ingest. Everything else
      // is carried, so creation provenance (authoredBy, agentId) survives edits.
      const { chunk: _chunk, chunkCount: _chunkCount, ...carriedMeta } = existingMeta;
      const ingested = await ingestObjectChunks(
        embedder,
        {
          provider: NOTE_KNOWLEDGE_PROVIDER,
          refId,
          content,
          metadata: {
            ...carriedMeta,
            kind: 'note',
            title: title ?? (typeof existingMeta.title === 'string' ? existingMeta.title : ''),
          },
          sourceAt: new Date().toISOString(),
        },
        // why: the caller's keywords, else the stored ones, never the org's model.
        { ...NOTE_CHUNKING, keywords: keywords ?? storedKeywords(existing) }
      );
      if (!ingested.ok) {
        return errText(
          ingested.err.type === 'EMBEDDING_FAILED'
            ? 'The embedding provider could not process the note; the previous version was removed but the new one was not saved. Retry to restore it.'
            : 'The knowledge store could not be written.'
        );
      }
      return textResult('Note updated.');
    }
  );

  server.registerTool(
    'knowledge_delete_note',
    {
      title: 'Knowledge · Act — Delete a personal note',
      description: 'Delete one of YOUR notes permanently.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        noteId: z.string().min(1).describe('The noteId to delete'),
      }),
    },
    async (args: Record<string, unknown>) => {
      const userEmail = context.userEmail;
      if (!userEmail) return errText(NO_EMAIL);
      const noteId = typeof args.noteId === 'string' ? args.noteId.trim() : '';
      if (!noteId) return errText('noteId is required.');

      const refId = noteRefId(userEmail, noteId);
      const existing = await findNoteChunk(refId);
      if (existing === 'DB_ERROR') return errText('Database unavailable.');
      if (!existing) return errText(`No note of yours has id ${noteId}.`);

      const deleted = await deleteObjectChunks(NOTE_KNOWLEDGE_PROVIDER, refId);
      if (!deleted.ok) return errText('The knowledge store could not be written.');
      return textResult('Note deleted.');
    }
  );

  server.registerTool(
    'knowledge_list_notes',
    {
      title: 'Knowledge · Read — List your notes',
      description:
        'List YOUR notes (newest first) with their noteIds — the ids knowledge_update_note ' +
        'and knowledge_delete_note take.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).optional().describe('Max notes (default 20)'),
      }),
    },
    async (args: Record<string, unknown>) => {
      const userEmail = context.userEmail;
      if (!userEmail) return errText(NO_EMAIL);
      const limit =
        typeof args.limit === 'number' ? Math.min(Math.max(Math.trunc(args.limit), 1), 50) : 20;

      const prefix = `${userEmail.toLowerCase()}/`;
      const rows = await getDataStore().knowledgeChunks.listByRefPrefix(
        NOTE_KNOWLEDGE_PROVIDER,
        prefix
      );

      // why: a note is stored as several chunk rows; the first chunk stands for it.
      const seen = new Map<string, { title: string; authoredBy: string; sourceAt: string }>();
      for (const row of rows) {
        const noteId = noteIdOfRefId(row.refId, userEmail.toLowerCase());
        if (seen.has(noteId)) continue;
        const meta: Record<string, unknown> =
          typeof row.metadata === 'object' && row.metadata !== null && !Array.isArray(row.metadata)
            ? { ...row.metadata }
            : {};
        seen.set(noteId, {
          title: typeof meta.title === 'string' ? meta.title : '(untitled)',
          authoredBy: meta.authoredBy === 'agent' ? 'agent' : 'user',
          sourceAt: row.sourceAt ? row.sourceAt.toISOString() : '',
        });
        if (seen.size >= limit) break;
      }

      if (seen.size === 0) return textResult('You have no notes yet.');
      const lines = [`${seen.size} note(s), newest first:`];
      for (const [noteId, note] of seen) {
        lines.push(
          '',
          `- ${note.title}${note.sourceAt ? ` — ${note.sourceAt}` : ''}` +
            `${note.authoredBy === 'agent' ? ' — written by a bot' : ''}`,
          `  noteId: ${noteId}`
        );
      }
      return textResult(lines.join('\n'));
    }
  );
}
