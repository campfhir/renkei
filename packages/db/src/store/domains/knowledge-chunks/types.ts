import type { MetadataFilterExpr } from './metadata-filter';

export type {
  MetadataFilterExpr,
  MetadataFilterOperator,
  MetadataFilterToken,
} from './metadata-filter';

/** invariant: `kind`, when given, pins the source to a single `metadata.kind`. */
export interface ChunkSource {
  provider: string;
  kind?: string;
}

/** invariant: the hybrid search and the recency browse narrow by the same filters. */
export interface ChunkFilters {
  /**
   * invariant: OR-ed; empty means every source. Providers are compared trimmed;
   * blank ones are dropped.
   */
  sources: readonly ChunkSource[];
  /**
   * invariant: only rows dated on or after `after` and before `before`; either
   * one excludes undated rows.
   */
  after: Date | null;
  before: Date | null;
  metadata: MetadataFilterExpr | null;
  /**
   * security: providers whose whole ACL is the ref's owner prefix. Their rows
   * are proposed only when `ref_id` starts with `ownerEmail/` (lower-cased).
   */
  ownerScopedProviders: readonly string[];
  ownerEmail: string;
  /**
   * invariant: providers whose rows belong to sources a person takes up one by
   * one (a Jira project, a Confluence space, a SharePoint library). A provider
   * named here has its rows proposed only when `metadata ->> key` is one of
   * `values`; with no values none of its rows are. A provider not named is left
   * whole.
   */
  memberScopes: readonly MemberScope[];
}

/**
 * invariant: `key` is the metadata key that names a row's source; `values` are
 * the sources of the provider a reader has taken up.
 */
export interface MemberScope {
  provider: string;
  key: string;
  values: readonly string[];
}

/** security: still ciphertext and still unverified. The gate decides what is shown. */
export interface ChunkCandidate {
  provider: string;
  refId: string;
  /** invariant: as stored (encrypted at rest). */
  content: string;
  /** invariant: parsed JSON the store does not read. */
  metadata: unknown;
  keywords: string[] | null;
  sourceAt: Date | null;
  /** invariant: cosine distance to the query; 0 on a browse row. */
  distance: number;
  /** invariant: the fused rank score (search only). */
  score: number | null;
  semanticHit: boolean | null;
  lexicalHit: boolean | null;
}

/** invariant: `content` arrives sealed, the rest plaintext. */
export interface KnowledgeChunkUpsert {
  provider: string;
  refId: string;
  metadata: Record<string, unknown>;
  /** invariant: as stored (encrypted at rest). */
  content: string;
  embedding: readonly number[];
  keywords: string[] | null;
  /**
   * invariant: the lexical index's inputs, in plaintext: title (weight A),
   * keywords (B), chunk text (C), under the text search configuration `config`.
   */
  search: { title: string; keywords: string; content: string; config: string };
  sourceAt: Date | null;
}

/**
 * security: the index only proposes. Every candidate still goes through the
 * live ACL gate in @renkei/knowledge before anything is disclosed.
 */
export interface KnowledgeChunkStore {
  /**
   * invariant: dated chunks only, newest first, at most `limit`. Ties on
   * `source_at` come back unordered.
   *
   * why: with more than one source named the limit is per source (one branch
   * each, merged newest first), so a quiet source still contributes.
   */
  listRecent(filters: ChunkFilters, limit: number): Promise<ChunkCandidate[]>;
  /**
   * invariant: the semantic arm (cosine distance to `vector`) and the lexical
   * arm (full-text match of the query text) each take their top `overfetch`.
   * They are fused by reciprocal rank (`rrfK`), best first, at most
   * `overfetch`.
   *
   * vendor: pgvector for the semantic arm, `websearch_to_tsquery` for the
   * lexical one.
   */
  searchHybrid(
    filters: ChunkFilters,
    query: {
      vector: readonly number[];
      text: string;
      overfetch: number;
      rrfK: number;
      /** invariant: the text search configuration the index was built with (Postgres only). */
      lexicalConfig: string;
      /** vendor: `hnsw.ef_search` for this query (Postgres only). */
      efSearch: number;
    }
  ): Promise<ChunkCandidate[]>;

  /**
   * invariant: replaces the stored chunk with the same (provider, ref id):
   * metadata, content, embedding, keywords, lexical entry and source date all
   * change; its id and creation time are kept.
   */
  upsert(chunk: KnowledgeChunkUpsert): Promise<void>;
  /**
   * invariant: an object's chunks are the bare ref id and every `refId#…`; with
   * `prefixOnly`, every ref id starting with `refId`. Resolves to how many
   * went.
   */
  deleteObject(
    provider: string,
    refId: string,
    options?: { prefixOnly?: boolean }
  ): Promise<number>;
  /**
   * invariant: the provider's chunks whose `metadata ->> key` is `value`;
   * resolves to how many went.
   */
  deleteByMetadata(provider: string, key: string, value: string): Promise<number>;
  /**
   * invariant: a scope's chunks (`metadata ->> scope.key` = value) whose epoch
   * (`metadata ->> epoch.key`) is anything but `epoch.value`, missing included.
   * Resolves to how many went.
   */
  deleteStaleScope(
    provider: string,
    scope: { key: string; value: string },
    epoch: { key: string; value: string }
  ): Promise<number>;
  /** invariant: covers the bare ref ids and their `#` chunks, by ref id. */
  objectMetadata(
    provider: string,
    refIds: readonly string[]
  ): Promise<{ refId: string; metadata: unknown }[]>;
  /**
   * invariant: among chunks under `refIdPrefix`, created at or after `since`,
   * other than `excludeRefId` and its `#` chunks. Cosine distance by pgvector;
   * null when there is none.
   */
  nearestDistance(
    vector: readonly number[],
    scope: { refIdPrefix: string; excludeRefId: string; since: Date }
  ): Promise<number | null>;
  /** invariant: `ref_id` exactly `refId`, or `refId#…` (a chunk suffix), by ref id then id. */
  objectChunks(provider: string, refId: string): Promise<KnowledgeObjectChunk[]>;
  /**
   * invariant: content and embedding are untouched. `title` is laid over
   * `metadata.title` when given, the keywords are replaced, and the lexical
   * entry is rebuilt from plaintext `lexical`: the title weighted A, the
   * keywords (joined ", ") B, the text C, under the text search configuration
   * `lexical.config`, NUL bytes dropped.
   */
  rewriteChunk(
    id: string,
    fields: {
      title?: string;
      keywords: string[] | null;
      lexical: { config: string; title: string; keywords: string[] | null; text: string };
    }
  ): Promise<void>;
  /**
   * invariant: `prefix` is case sensitive. Newest `source_at` first (undated
   * first, as DESC puts nulls), then by ref id and id.
   */
  listByRefPrefix(provider: string, prefix: string): Promise<KnowledgeObjectChunk[]>;
  /**
   * invariant: ref id starts with `refIdPrefix` but not with
   * `exceptRefIdPrefix` (both literal, case sensitive) and `source_at` falls in
   * [from, to); undated chunks stay. Resolves to how many went.
   */
  deleteSourcedBetween(
    provider: string,
    scope: { refIdPrefix: string; exceptRefIdPrefix: string; from: Date; to: Date }
  ): Promise<number>;
  /** invariant: no lexical entry yet means `search_text` NULL; by id, at most `limit`. */
  listUnsearchable(limit: number): Promise<KnowledgeObjectChunk[]>;
  /**
   * invariant: the parts are plaintext, in the shape `upsert` takes as
   * `search`.
   *
   * why: null gives the chunk an empty entry, so a backfill stops re-selecting
   * a chunk it cannot read.
   */
  setSearchText(id: string, search: KnowledgeChunkUpsert['search'] | null): Promise<void>;
  /**
   * invariant: multi-chunk means `metadata.chunkCount` above 1; id after
   * `after` when given, by id, at most `limit`.
   *
   * vendor: the count is read as an integer, and Postgres's cast refuses a
   * non-integer one with 22P02.
   */
  listMultiChunk(after: string | null, limit: number): Promise<KnowledgeObjectChunk[]>;

  setEmbedding(id: string, embedding: readonly number[]): Promise<void>;
  /**
   * invariant: an object is a provider and a ref id without its `#0001` chunk
   * suffix. By provider then object ref, at most `limit`.
   */
  listObjectsWithoutKeywords(limit: number): Promise<{ provider: string; objectRef: string }[]>;
  /** invariant: `prefix` is case sensitive; by id, at most `limit`. */
  listContentWithoutPrefix(
    prefix: string,
    limit: number
  ): Promise<{ id: string; content: string }[]>;
  /** invariant: the content is already sealed by the caller. */
  setContent(id: string, content: string): Promise<void>;
}

export interface KnowledgeObjectChunk {
  id: string;
  refId: string;
  /** invariant: as stored (encrypted at rest). */
  content: string;
  /** invariant: parsed JSON the store does not read. */
  metadata: unknown;
  keywords: string[] | null;
  sourceAt: Date | null;
}
