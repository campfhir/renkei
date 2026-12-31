import type { MetadataFilterExpr } from './metadata-filter';

export type {
  MetadataFilterExpr,
  MetadataFilterOperator,
  MetadataFilterToken,
} from './metadata-filter';

/** One selectable source: a provider, optionally pinned to a single `metadata.kind`. */
export interface ChunkSource {
  provider: string;
  kind?: string;
}

/** What narrows a candidate set, shared by the hybrid search and the recency browse. */
export interface ChunkFilters {
  /** OR-ed; empty means every source. Providers are compared trimmed; blank ones are dropped. */
  sources: readonly ChunkSource[];
  /** Only rows dated on/after `after` and before `before`; undated rows are excluded by either. */
  after: Date | null;
  before: Date | null;
  metadata: MetadataFilterExpr | null;
  /**
   * Providers whose whole ACL is the ref's owner prefix: their rows are
   * proposed only when `ref_id` starts with `ownerEmail/` (lower-cased).
   */
  ownerScopedProviders: readonly string[];
  ownerEmail: string;
  /**
   * Providers whose rows belong to sources a person takes up one by one (a
   * Jira project, a Confluence space, a SharePoint library, a OneDrive): a
   * provider named here has its rows proposed only when their `scope_key`
   * is one of `values`, or their ref one of `refIds`. With neither none of
   * its rows are; a provider not named is left whole.
   */
  memberScopes: readonly MemberScope[];
}

/** The sources of one provider a reader has taken up, by scope key. */
export interface MemberScope {
  provider: string;
  values: readonly string[];
  /**
   * Rows of the provider proposed one by one as well, by ref: what was
   * shared with the reader out of a source that is somebody else's.
   */
  refIds?: readonly string[];
}

/** A proposed chunk, still ciphertext and still unverified — the gate decides what is shown. */
export interface ChunkCandidate {
  provider: string;
  refId: string;
  /** As stored (encrypted at rest). */
  content: string;
  /** Parsed JSON, unread. */
  metadata: unknown;
  keywords: string[] | null;
  sourceAt: Date | null;
  /** Cosine distance to the query; 0 on a browse row. */
  distance: number;
  /** The fused rank score (search only). */
  score: number | null;
  semanticHit: boolean | null;
  lexicalHit: boolean | null;
  /** Of a lexical hit: it holds every word of the query, not only most of them. */
  everyWord: boolean | null;
}

/** One chunk as an ingest writes it; `content` arrives sealed, the rest plaintext. */
export interface KnowledgeChunkUpsert {
  provider: string;
  refId: string;
  metadata: Record<string, unknown>;
  /** As stored (encrypted at rest). */
  content: string;
  embedding: readonly number[];
  keywords: string[] | null;
  /**
   * The lexical index's inputs, in plaintext: title (weight A), keywords
   * (B), chunk text (C), under the text search configuration `config`.
   */
  search: { title: string; keywords: string; content: string; config: string };
  sourceAt: Date | null;
}

/**
 * The knowledge index (`knowledge_chunks`), read for retrieval. It only
 * proposes: every candidate still goes through the live ACL gate in
 * @renkei/knowledge before anything is disclosed.
 */
export interface KnowledgeChunkStore {
  /**
   * The newest DATED chunks, newest first, at most `limit` — per source
   * when more than one source is named (one branch each, merged newest
   * first), so a quiet source still contributes. Ties on `source_at` come
   * back unordered.
   */
  listRecent(filters: ChunkFilters, limit: number): Promise<ChunkCandidate[]>;
  /**
   * Hybrid retrieval: a semantic arm (cosine distance to `vector`) and a
   * lexical arm (full-text match of `query`), each taking its top
   * `overfetch`, fused by reciprocal rank (`rrfK`), at most `overfetch`.
   * Chunks holding every word of the query come first, then the rest, each
   * by fused score.
   *
   * The lexical arm asks for every word. Only when no chunk has them all,
   * and there are several, does it take chunks holding at least half, the
   * ones with more words first (`everyWord` false).
   *
   * pgvector for the semantic arm, `websearch_to_tsquery` for the lexical one.
   * Where the server's pgvector can (0.8 and up), the semantic arm keeps
   * reading the ANN index until `overfetch` rows pass the filters, so a
   * reader with few sources in a large index is not left with the handful
   * of their rows that happened to be among the index's first candidates.
   */
  searchHybrid(
    filters: ChunkFilters,
    query: {
      vector: readonly number[];
      text: string;
      overfetch: number;
      rrfK: number;
      /** The text search configuration the index was built with (Postgres only). */
      lexicalConfig: string;
      /** `hnsw.ef_search` for this query (Postgres only). */
      efSearch: number;
    }
  ): Promise<ChunkCandidate[]>;

  /**
   * Write one chunk, replacing the stored one with the same (provider,
   * ref id) — metadata, content, embedding, keywords, lexical entry and
   * source date all — and keeping its id and creation time.
   */
  upsert(chunk: KnowledgeChunkUpsert): Promise<void>;
  /**
   * Delete one object's chunks — the bare ref id and every `refId#…` — or,
   * `prefixOnly`, every ref id starting with `refId`. Returns how many went.
   */
  deleteObject(
    provider: string,
    refId: string,
    options?: { prefixOnly?: boolean }
  ): Promise<number>;
  /** Delete the provider's chunks whose `metadata ->> key` is `value`; returns how many. */
  deleteByMetadata(provider: string, key: string, value: string): Promise<number>;
  /**
   * Delete a scope's chunks (`metadata ->> scope.key` = value) whose epoch
   * (`metadata ->> epoch.key`) is anything but `epoch.value`, missing
   * included; returns how many.
   */
  deleteStaleScope(
    provider: string,
    scope: { key: string; value: string },
    epoch: { key: string; value: string }
  ): Promise<number>;
  /**
   * Every chunk the provider holds under one scope (`scope_key`), by ref
   * id: its ref id and its `metadata ->> stampKey`, null where it has none.
   * What a sweep compares a source's listing with.
   */
  scopeStamps(
    provider: string,
    scopeKey: string,
    stampKey: string
  ): Promise<{ refId: string; stamp: string | null }[]>;
  /** The metadata of the named objects' chunks (bare ref ids and their `#` chunks), by ref id. */
  objectMetadata(
    provider: string,
    refIds: readonly string[]
  ): Promise<{ refId: string; metadata: unknown }[]>;
  /**
   * The smallest cosine distance from `vector` to a chunk under
   * `refIdPrefix`, created at or after `since`, other than `excludeRefId`
   * and its `#` chunks; null when there is none, by pgvector.
   */
  nearestDistance(
    vector: readonly number[],
    scope: { refIdPrefix: string; excludeRefId: string; since: Date }
  ): Promise<number | null>;
  /**
   * Every chunk of one object: `ref_id` exactly `refId`, or `refId#…` (a
   * chunk suffix), by ref id then id.
   */
  objectChunks(provider: string, refId: string): Promise<KnowledgeObjectChunk[]>;
  /**
   * Rewrite one chunk's searchable fields in place (content and embedding
   * untouched): `title` laid over `metadata.title` when given, the keywords
   * replaced, and the lexical entry rebuilt from PLAINTEXT `lexical` — the
   * title weighted A, the keywords (joined ", ") B, the text C, under the
   * text search configuration `lexical.config`, NUL bytes dropped.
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
   * One provider's chunks whose ref id starts with `prefix` (case
   * sensitive), newest `source_at` first (undated first, as DESC puts
   * nulls), then by ref id and id.
   */
  listByRefPrefix(provider: string, prefix: string): Promise<KnowledgeObjectChunk[]>;
  /**
   * Delete the provider's chunks whose ref id starts with `refIdPrefix` but
   * not with `exceptRefIdPrefix` (both literal, case sensitive) and whose
   * `source_at` falls in [from, to); undated chunks stay. Returns how many.
   */
  deleteSourcedBetween(
    provider: string,
    scope: { refIdPrefix: string; exceptRefIdPrefix: string; from: Date; to: Date }
  ): Promise<number>;
  /** Chunks with no lexical entry yet (`search_text` NULL), by id, at most `limit`. */
  listUnsearchable(limit: number): Promise<KnowledgeObjectChunk[]>;
  /**
   * Rebuild one chunk's lexical entry from PLAINTEXT parts (the shape
   * `upsert` takes as `search`) — or, null, give it an empty one so a
   * backfill stops re-selecting a chunk it cannot read.
   */
  setSearchText(id: string, search: KnowledgeChunkUpsert['search'] | null): Promise<void>;
  /**
   * Chunks of multi-chunk objects (`metadata.chunkCount` above 1, read as
   * an integer — a non-integer count is refused, 22P02, as Postgres's cast
   * does), id after `after` when given, by id, at most `limit`.
   */
  listMultiChunk(after: string | null, limit: number): Promise<KnowledgeObjectChunk[]>;
  /** Replace one chunk's embedding. */
  setEmbedding(id: string, embedding: readonly number[]): Promise<void>;
  /**
   * The objects (provider, and ref id without its `#0001` chunk suffix)
   * that have a chunk with no keywords, by provider then object ref, at
   * most `limit`.
   */
  listObjectsWithoutKeywords(limit: number): Promise<{ provider: string; objectRef: string }[]>;
  /** Chunks whose stored content does not start with `prefix` (case sensitive), by id, at most `limit`. */
  listContentWithoutPrefix(
    prefix: string,
    limit: number
  ): Promise<{ id: string; content: string }[]>;
  /** Replace one chunk's stored content (already sealed by the caller). */
  setContent(id: string, content: string): Promise<void>;
}

/** One stored chunk of an object (a note, an issue), still ciphertext. */
export interface KnowledgeObjectChunk {
  id: string;
  refId: string;
  /** As stored (encrypted at rest). */
  content: string;
  /** Parsed JSON, unread. */
  metadata: unknown;
  keywords: string[] | null;
  sourceAt: Date | null;
}
