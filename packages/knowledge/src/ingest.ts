/**
 * invariant: this ingests a single chunk. An object that may exceed one
 * embedding-sized chunk goes through ingestObjectChunks (chunking.ts),
 * which delegates here per chunk.
 */

import { getDataStore } from '@renkei/db';
import { contentEncryptionKey, encryptContent } from '@renkei/crypto';
import { ok, err, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { EmbeddingProvider } from './embeddings';
import { titleOf } from './context';

export interface KnowledgeChunkInput {
  /** invariant: with refId, the SourceRef the retrieval gate verifies. The connector defines refId's shape. */
  provider: string;
  refId: string;
  content: string;
  /** security: narrows candidates and is shown; never authorization. */
  metadata: Record<string, unknown>;
  /**
   * invariant: the source document's own timestamp (mail received, page
   * modified…), ISO-8601, which is what date filters mean by "when". It is
   * not the row's `created_at`, which is ingest time and is deliberately
   * not refreshed on re-ingest. Omitted or null reads as "undated", and a
   * date filter excludes it.
   */
  sourceAt?: string | null;
  /**
   * invariant: the object's LLM-extracted search terms (keywords.ts),
   * shared by every chunk of it. Omitted or null stores NULL ("not
   * extracted"), which the reindex sweep later fills. An empty array stores
   * as empty and is left alone ("extracted, nothing worth indexing").
   */
  keywords?: readonly string[] | null;
}

/**
 * invariant: the lexical index is built and queried with this one
 * constant. A tsvector built under one config does not match a tsquery
 * parsed under another, so the two sides must never be able to disagree.
 *
 * vendor: 'english' stems and drops stopwords, which is right for the prose
 * most orgs index, and still tokenises identifiers ("ENG-787" → eng-787,
 * eng, 787), the exact tokens dense retrieval is worst at.
 */
export const LEXICAL_CONFIG = 'english';

/**
 * vendor: Postgres refuses U+0000 in any text value ("invalid byte sequence
 * for encoding UTF8: 0x00"), and extracted document text (PDF, docx) and
 * the odd mail body carry it.
 *
 * why: the stored content never met that rule because it is ciphertext.
 * The lexical index is the first place the plaintext reaches the database,
 * and a single such chunk failed its whole ingest, and every reindex batch
 * that included it, with that error.
 */
export function postgresText(value: string): string {
  return value.includes('\u0000') ? value.split('\u0000').join('') : value;
}

/**
 * why: three weights, the document's title at A, its extracted keywords at
 * B and the chunk text at C. A query naming a page ranks that page's chunks
 * first, a query naming what a page is about ranks it next, and a chunk
 * that merely mentions the words comes last.
 *
 * security: built from plaintext. The stored content is ciphertext, so this
 * is the one place a chunk's words reach Postgres in the clear, and the
 * tsvector the store builds from it is a bag of stemmed lexemes rather than
 * the text itself. See migration 079 for the at-rest trade-off that
 * accepts.
 */
export function searchTextParts(
  title: string,
  keywords: readonly string[] | null | undefined,
  content: string
): { title: string; keywords: string; content: string; config: string } {
  return {
    title: postgresText(title),
    keywords: postgresText((keywords ?? []).join(', ')),
    content: postgresText(content),
    config: LEXICAL_CONFIG,
  };
}

/** why: an unparseable date is stored as NULL (undated) rather than throwing mid-ingest. */
function sourceAtValue(sourceAt: string | null | undefined): Date | null {
  if (!sourceAt) return null;
  const parsed = new Date(sourceAt);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function ingestChunk(
  embedder: EmbeddingProvider,
  chunk: KnowledgeChunkInput
): Promise<Result<void, 'EMBEDDING_FAILED' | 'DB_ERROR' | 'ENCRYPTION_FAILED'>> {
  const embedded = await embedder.embed([chunk.content], 'passage');
  if (!embedded.ok) return embedded;
  return upsertChunkRow(chunk, embedded.val[0] ?? []);
}

export async function upsertChunkRow(
  chunk: KnowledgeChunkInput,
  embedding: readonly number[]
): Promise<Result<void, 'DB_ERROR' | 'ENCRYPTION_FAILED'>> {
  // security: content is ciphertext at rest. The embedding vector stays as
  // computed from the plaintext (that is the whole point of having it), and
  // provider/ref_id/metadata stay plaintext because the ACL gate, the
  // owner-scope prefix filter and the search filters all match on them.
  const keyResult = contentEncryptionKey();
  if (!keyResult.ok) {
    return err('ENCRYPTION_FAILED' as const, { message: keyResult.err.message });
  }
  const storedContent = encryptContent(chunk.content, keyResult.val);
  const keywords = chunk.keywords ? chunk.keywords.map(postgresText) : null;
  const searchText = searchTextParts(titleOf(chunk.metadata), keywords, chunk.content);

  const sourceAt = sourceAtValue(chunk.sourceAt);
  const result = await wrapAsync(
    () =>
      getDataStore().knowledgeChunks.upsert({
        provider: chunk.provider,
        refId: chunk.refId,
        metadata: chunk.metadata,
        content: storedContent,
        embedding,
        keywords,
        search: searchText,
        sourceAt,
      }),
    'DB_ERROR' as const
  );
  if (!result.ok) return result;
  return ok();
}
