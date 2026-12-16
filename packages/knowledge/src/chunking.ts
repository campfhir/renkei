/**
 * invariant: a multi-chunk object keeps one logical refId, and its stored
 * rows carry `${refId}#0001`-style suffixes. The unique (tenant_id,
 * provider, ref_id) index then still applies per chunk, and the ACL gate
 * keeps working because verifiers derive ownership from the refId prefix,
 * which the suffix never disturbs.
 *
 * why: re-ingesting an object deletes its stale rows first. A shrunken
 * object must not leave orphaned high-index chunks behind, and one that
 * shrank to a single chunk must not leave suffixed leftovers beside the
 * bare-refId row.
 */

import { getDataStore } from '@renkei/db';
import { ok, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { upsertChunkRow } from './ingest';
import type { KnowledgeChunkInput } from './ingest';
import type { EmbeddingProvider } from './embeddings';
import { chunkContext, embeddingInput, titleOf } from './context';
import { resolveKeywordExtractor, normalizeKeywords } from './keywords';
import type { KeywordExtractor } from './keywords';

export interface ChunkTextOptions {
  /** invariant: a hard ceiling per chunk, in characters. */
  maxChars?: number;
  /** invariant: characters of trailing context carried into the next chunk. */
  overlap?: number;
}

const DEFAULT_MAX_CHARS = 2_000;
const DEFAULT_OVERLAP = 200;

/**
 * why: the provider API takes an array, so a multi-chunk object costs
 * ceil(n/64) round-trips instead of n. 64 keeps request bodies well under
 * typical provider payload limits at the default 2000-char chunk size.
 */
const EMBED_BATCH_MAX = 64;

/**
 * why: character-based on purpose. It needs no tokenizer dependency, and
 * embedding providers are org configuration, so no single tokenizer would
 * be right anyway.
 */
export function chunkText(text: string, options: ChunkTextOptions = {}): string[] {
  const maxChars = Math.max(1, options.maxChars ?? DEFAULT_MAX_CHARS);
  const overlap = Math.min(Math.max(0, options.overlap ?? DEFAULT_OVERLAP), maxChars - 1);

  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxChars) return [trimmed];

  const chunks: string[] = [];
  let start = 0;
  while (start < trimmed.length) {
    let end = Math.min(start + maxChars, trimmed.length);
    if (end < trimmed.length) {
      const window = trimmed.slice(start, end);
      const breakAt = preferredBreak(window);
      if (breakAt > 0) end = start + breakAt;
    }
    const piece = trimmed.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= trimmed.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

/** invariant: 0 means no break falls in the second half of the window. */
function preferredBreak(window: string): number {
  const half = Math.floor(window.length / 2);
  for (const pattern of ['\n\n', '\n', ' ']) {
    const at = window.lastIndexOf(pattern);
    if (at > half) return at + pattern.length;
  }
  return 0;
}

/** invariant: `index` is 1-based. A single-chunk object keeps the bare refId. */
export function chunkRefId(refId: string, index: number, total: number): string {
  if (total <= 1) return refId;
  return `${refId}#${String(index).padStart(4, '0')}`;
}

/**
 * invariant: covers the bare refId and every `#`-suffixed row. With
 * `prefixOnly` the exact-match arm is skipped and refId is purely a prefix,
 * which is how a disconnect purges everything under `${upn}/`.
 */
export async function deleteObjectChunks(
  provider: string,
  refId: string,
  options: { prefixOnly?: boolean } = {}
): Promise<Result<void, 'DB_ERROR'>> {
  const result = await wrapAsync(
    () => getDataStore().knowledgeChunks.deleteObject(provider, refId, options),
    'DB_ERROR' as const
  );
  if (!result.ok) return result;
  return ok();
}

/**
 * why: Atlassian refIds are issue keys and page ids with no scope in them,
 * so a ref-id prefix cannot express "everything from space ENG". The poller
 * records the scope in metadata so that purging a watch is possible without
 * re-listing the whole space from the provider.
 */
export async function deleteChunksByMetadata(
  provider: string,
  key: string,
  value: string
): Promise<Result<number, 'DB_ERROR'>> {
  const result = await wrapAsync(
    () => getDataStore().knowledgeChunks.deleteByMetadata(provider, key, value),
    'DB_ERROR' as const
  );
  if (!result.ok) return result;
  return ok(result.val);
}

/**
 * why: change detection reads these in one query per sync round rather than
 * one per item.
 *
 * invariant: a chunked document has no row at its bare refId (chunkRefId
 * suffixes every chunk once there is more than one), so matching has to
 * allow the `#0001` form too. Chunks of one object share their metadata, so
 * the first row seen per object is kept, which is all a cTag comparison
 * needs.
 */
export async function readObjectMetadataBatch(
  provider: string,
  refIds: readonly string[]
): Promise<Result<Map<string, Record<string, unknown>>, 'DB_ERROR'>> {
  if (refIds.length === 0) return ok(new Map());
  const result = await wrapAsync(
    () => getDataStore().knowledgeChunks.objectMetadata(provider, refIds),
    'DB_ERROR' as const
  );
  if (!result.ok) return result;

  const byRefId = new Map<string, Record<string, unknown>>();
  for (const row of result.val) {
    const hash = row.refId.indexOf('#');
    const base = hash > 0 ? row.refId.slice(0, hash) : row.refId;
    if (byRefId.has(base)) continue;
    const metadata = row.metadata;
    if (typeof metadata === 'object' && metadata !== null && !Array.isArray(metadata)) {
      byRefId.set(base, { ...metadata });
    }
  }
  return ok(byRefId);
}

/**
 * why: mark-and-sweep. The mailbox path purges up front on a cursorless
 * round because re-fetching mail is cheap. For drives it is not: purging
 * first would discard the cTags every skip decision depends on and force a
 * whole library to re-download. So each ingest carries the round's epoch.
 *
 * invariant: call only once the enumeration has completed. Only then is
 * whatever still bears an older epoch really gone from the source.
 */
export async function deleteStaleScopeChunks(
  provider: string,
  scope: { key: string; value: string },
  epoch: { key: string; value: string }
): Promise<Result<number, 'DB_ERROR'>> {
  const result = await wrapAsync(
    () => getDataStore().knowledgeChunks.deleteStaleScope(provider, scope, epoch),
    'DB_ERROR' as const
  );
  if (!result.ok) return result;
  return ok(result.val);
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * why: a single-chunk object is embedded as it is. Every connector's
 * document already opens with its own head (the Subject line, the
 * `# title`, the `Meeting:` line), so a header would only repeat it and,
 * for mail, would break the sanitizer's precomputed-vector reuse, which
 * embedded exactly the stored content. The header is for the pieces of a
 * multi-chunk object, which lost that head (see context.ts). Chunk 1 of
 * such an object gets it too, harmlessly: one rule for every piece is
 * easier to reason about, and to reindex.
 */
export function embeddingInputs(pieces: readonly string[], context: string): string[] {
  if (pieces.length <= 1 || !context) return [...pieces];
  return pieces.map((piece) => embeddingInput(context, piece));
}

function isKeywordExtractor(
  value: KeywordExtractor | readonly string[]
): value is KeywordExtractor {
  return !Array.isArray(value);
}

/**
 * why: stale rows are deleted first so a re-ingest is an exact replacement.
 * A multi-chunk object's rows carry `chunk`/`chunkCount` in their metadata
 * so hits can say where in the object they came from.
 */
export async function ingestObjectChunks(
  embedder: EmbeddingProvider,
  object: KnowledgeChunkInput,
  options: ChunkTextOptions & {
    /**
     * invariant: a vector an earlier stage computed for exactly this content
     * (the email sanitizer's near-duplicate check). It is used only when the
     * object fits in one chunk and the content matches verbatim. Otherwise
     * chunk boundaries differ from what was embedded and the vector would
     * lie.
     */
    precomputed?: { content: string; vector: readonly number[] };
    /**
     * invariant: omitted means the header is derived from the metadata's
     * title (context.ts); '' embeds the bare pieces.
     */
    context?: string;
    /**
     * invariant: null indexes without keywords; omitted resolves the org's
     * extractor from its configuration (keywords.ts).
     *
     * why: a list is accepted because an agent writing its own note inlines
     * its keywords. It is a model already, and asking another would be
     * paying twice.
     */
    keywords?: KeywordExtractor | readonly string[] | null;
  } = {}
): Promise<
  Result<
    { chunks: number; keywords: number },
    'EMBEDDING_FAILED' | 'DB_ERROR' | 'ENCRYPTION_FAILED'
  >
> {
  const pieces = chunkText(object.content, options);

  const cleared = await deleteObjectChunks(object.provider, object.refId);
  if (!cleared.ok) return cleared;
  if (pieces.length === 0) return ok({ chunks: 0, keywords: 0 });

  // why: one extraction per object, before anything is written, so every
  // chunk stores the same list.
  //
  // invariant: keywords are enrichment only. A failed or absent extractor
  // leaves `keywords` NULL for the reindex sweep and the object still
  // indexes: an LLM outage must never stop the index from growing.
  let keywords: string[] | null = null;
  const supplied = options.keywords;
  if (supplied !== undefined && supplied !== null && !isKeywordExtractor(supplied)) {
    keywords = normalizeKeywords(supplied);
  } else {
    const extractor = supplied === undefined ? await resolveKeywordExtractor() : supplied;
    if (extractor) {
      const extracted = await extractor.extract({
        title: titleOf(object.metadata),
        content: object.content,
      });
      if (extracted.ok) keywords = extracted.val;
    }
  }

  const context = options.context ?? chunkContext(object.metadata);
  const inputs = embeddingInputs(pieces, context);

  const vectors: number[][] = [];
  if (pieces.length === 1 && options.precomputed && options.precomputed.content === inputs[0]) {
    vectors.push([...options.precomputed.vector]);
  } else {
    for (let at = 0; at < inputs.length; at += EMBED_BATCH_MAX) {
      const embedded = await embedder.embed(inputs.slice(at, at + EMBED_BATCH_MAX), 'passage');
      if (!embedded.ok) return embedded;
      vectors.push(...embedded.val);
    }
  }

  for (const [index, content] of pieces.entries()) {
    const upserted = await upsertChunkRow(
      {
        provider: object.provider,
        refId: chunkRefId(object.refId, index + 1, pieces.length),
        content,
        metadata:
          pieces.length > 1
            ? { ...object.metadata, chunk: index + 1, chunkCount: pieces.length }
            : object.metadata,
        // why: every chunk of one document shares the document's date, so a date
        // filter can't return some chunks of an item and hide the rest.
        sourceAt: object.sourceAt,
        keywords,
      },
      vectors[index] ?? []
    );
    if (!upserted.ok) return upserted;
  }
  return ok({ chunks: pieces.length, keywords: keywords?.length ?? 0 });
}
