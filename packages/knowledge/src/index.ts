/**
 * security: the index only proposes candidates (cosine distance fused with
 * a lexical ranking). Every candidate passes through the live ACL gate
 * (@renkei/gates, RENKEI.md Decisions #14/#18) before anything is returned.
 * The index is never authorization; the gate is.
 */

import type { MetadataFilterExpr } from './metadata-filter';
import { getDataStore, type ChunkCandidate, type ChunkFilters, type MemberScope } from '@renkei/db';
import { contentEncryptionKey, revealContent } from '@renkei/crypto';
import { verifyCandidates } from '@renkei/gates';
import type { AccessVerifier, SourceRef, VerifierLogger } from '@renkei/gates';
import { ok, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { EmbeddingProvider } from './embeddings';
import { LEXICAL_CONFIG } from './ingest';

export {
  EMBEDDINGS_CONNECTOR,
  OpenAiCompatibleEmbeddings,
  resolveEmbeddingProvider,
  resolveKnowledge,
  parseMaxDistance,
  vectorLiteral,
  type EmbeddingProvider,
  type EmbeddingPurpose,
  type EmbeddingOptions,
  type KnowledgeTuning,
  type KnowledgeProvider,
} from './embeddings';

export {
  chunkText,
  chunkRefId,
  deleteObjectChunks,
  deleteChunksByMetadata,
  readObjectMetadataBatch,
  deleteStaleScopeChunks,
  ingestObjectChunks,
  embeddingInputs,
  escapeLike,
  type ChunkTextOptions,
} from './chunking';

export {
  ingestChunk,
  upsertChunkRow,
  searchTextParts,
  postgresText,
  LEXICAL_CONFIG,
  type KnowledgeChunkInput,
} from './ingest';

export { titleOf, chunkContext, embeddingInput } from './context';

export {
  resolveKeywordExtractor,
  createLlmKeywordExtractor,
  parseKeywords,
  normalizeKeywords,
  keywordPrompt,
  KEYWORD_INPUT_MAX_CHARS,
  MAX_KEYWORDS,
  type KeywordExtractor,
  type KeywordExtractorOptions,
} from './keywords';

export {
  reindexLexicalBatch,
  reembedBatch,
  extractKeywordsBatch,
  isReindexKind,
  REINDEX_KINDS,
  type ReindexKind,
  type BatchOutcome,
} from './reindex';

export {
  relevanceOf,
  RELEVANCE_LABELS,
  DEFAULT_RELEVANCE_BANDS,
  type Relevance,
} from './relevance';

export {
  NOTE_KNOWLEDGE_PROVIDER,
  AUTHORED_PROVIDERS,
  NOTE_CHUNKING,
  noteRefId,
  ownerOfNoteRefId,
  createNoteAccessVerifier,
} from './note';

/**
 * invariant: `lexical` alone means the words matched but the vector did not
 * rank the row, the exact-identifier case hybrid search exists for; its
 * distance is reported but was not what found it. `none` is a browse row,
 * where no query was involved.
 */
export type MatchKind = 'semantic' | 'lexical' | 'both' | 'none';

export interface KnowledgeHit {
  provider: string;
  refId: string;
  content: string;
  metadata: Record<string, unknown>;
  /** invariant: cosine distance; smaller is closer. */
  distance: number;
  /**
   * invariant: the fused rank score that ordered the list; larger is
   * better. It means something only relative to the other hits of the same
   * search, and a browse row carries 0.
   */
  score: number;
  matched: MatchKind;
  /** invariant: the LLM-extracted search terms (keywords.ts); empty when none were extracted. */
  keywords: string[];
  /** invariant: the source document's own date; null when the connector recorded none. */
  sourceAt: string | null;
}

export interface SearchTimings {
  /** invariant: 0 for a browse, which embeds no query. */
  embedMs: number;
  queryMs: number;
  /** invariant: bounded by the gate's budget. */
  verifyMs: number;
}

export interface KnowledgeSearchResult {
  hits: KnowledgeHit[];
  /** invariant: candidates withheld by the gate are counted here, never silently dropped. */
  elided: number;
  /**
   * invariant: the part of `elided` that went unanswered before the gate's
   * budget expired, rather than being refused.
   *
   * why: callers should say so. "Withheld" and "we could not check in time"
   * look identical in a result list, and only one of them means something
   * is wrong.
   */
  unverified: number;
  /**
   * invariant: candidates the vector proposed beyond `maxDistance` with no
   * lexical match to vouch for them. They are never disclosed, only
   * counted.
   *
   * why: a caller can then say "there were weaker matches" instead of
   * presenting nothing as if nothing were near.
   */
  weak: number;
  /**
   * why: retrieval is three round trips of very different kinds, and a slow
   * search is fixed differently depending on which one it was. Callers can
   * log the split, not just the sum.
   */
  timings: SearchTimings;
}

export interface SearchOptions {
  /** security: whose access the gate verifies. Nothing is disclosed without it. */
  userEmail: string;
  query: string;
  k: number;
  embedder: EmbeddingProvider;
  verifiers: ReadonlyMap<string, AccessVerifier>;
  /** security: the verification time budget. Expired means denied (gate semantics). */
  budgetMs?: number;
  /** security: a failed verifier's refs are withheld whether or not it is reported here. */
  log?: VerifierLogger;
  /** example: the object that triggered the search. */
  excludeRef?: SourceRef;
  /**
   * invariant: empty or omitted searches everything; the list is OR-ed.
   *
   * why: a source is a provider optionally pinned to one `metadata.kind`,
   * and that shape is load-bearing. Separate provider and kind lists would
   * AND, so asking for {microsoft,msg} + {jira} would either drop Jira (no
   * chunk has kind 'msg') or, if the kind were dropped to save it, quietly
   * widen microsoft to calendar and tasks too.
   */
  sources?: readonly SourceFilter[];
  /** invariant: an ISO-8601 instant, inclusive. Undated rows are excluded. */
  after?: string;
  /** invariant: an ISO-8601 instant, exclusive. Undated rows are excluded. */
  before?: string;
  metadata?: MetadataFilterExpr | null;
  memberScopes?: readonly MemberScope[];
  /**
   * invariant: the cosine distance past which a semantic-only candidate is
   * dropped and counted in `weak` (KnowledgeTuning.maxDistance). Omitted or
   * null means no cutoff.
   *
   * why: a candidate the lexical arm matched is kept whatever its distance.
   * An exact token match is precisely the case where the vector is wrong
   * about distance.
   */
  maxDistance?: number | null;
  /**
   * why: collapsing a document to its best-ranked chunk makes `k` count
   * documents rather than pieces of the same long one. It is done before
   * the gate: a document's chunks share an ACL, so verifying one answers
   * for all, and the verifiers' budget is spent on distinct objects.
   */
  perDocument?: boolean;
}

/** why: a malformed date filter is ignored (null) rather than matching nothing. */
function boundary(value: string | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** vendor: the driver may hand back a Date or a string, depending on the column type. */
function sourceAtIso(value: Date | string | null): string | null {
  if (value === null) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export interface SourceFilter {
  provider: string;
  /** invariant: a `metadata.kind` value; omitted means every kind of that provider. */
  kind?: string;
}

interface CandidateFilters {
  sources?: readonly SourceFilter[];
  after?: string;
  before?: string;
  metadata?: MetadataFilterExpr | null;
  /**
   * invariant: the sources the reader has taken up, for providers whose
   * content is indexed source by source (a Jira project, a Confluence
   * space, a SharePoint library). A provider named here proposes only rows
   * of the sources listed; omitted narrows no provider this way.
   *
   * why: what a colleague indexed is not the reader's until they add it
   * themselves, whatever they could open in the tool.
   */
  memberScopes?: readonly MemberScope[];
}

/**
 * security: providers whose verifiers are ownerScoped (their whole ACL is
 * the ref's owner prefix, see AccessVerifier) admit only the requester's
 * own rows into the candidate set. Foreign-owned rows would be withheld by
 * the gate anyway, but fetching them still counts them, and a withheld
 * tally of a coworker's mailbox is itself a disclosure, besides eating
 * overfetch slots that owned rows could have filled.
 *
 * why: providers without the flag, including providers with no verifier at
 * all, pass through untouched, so live-verified content and deployment bugs
 * are still counted honestly.
 */
function chunkFilters(
  filters: CandidateFilters,
  verifiers: ReadonlyMap<string, AccessVerifier>,
  userEmail: string
): ChunkFilters {
  return {
    sources: filters.sources ?? [],
    after: boundary(filters.after),
    before: boundary(filters.before),
    metadata: filters.metadata ?? null,
    ownerScopedProviders: [...verifiers.values()]
      .filter((verifier) => verifier.ownerScoped)
      .map((verifier) => verifier.provider),
    ownerEmail: userEmail,
    memberScopes: filters.memberScopes ?? [],
  };
}

/** invariant: null renders every hit's content as unavailable. */
function contentKeyOrNull(): Buffer | null {
  const keyResult = contentEncryptionKey();
  return keyResult.ok ? keyResult.val : null;
}

function matchKindOf(row: ChunkCandidate): MatchKind {
  const semantic = row.semanticHit === true;
  const lexical = row.lexicalHit === true;
  if (semantic && lexical) return 'both';
  if (lexical) return 'lexical';
  if (semantic) return 'semantic';
  return 'none';
}

function toHit(row: ChunkCandidate, contentKey: Buffer | null): KnowledgeHit {
  const score = Number(row.score ?? 0);
  return {
    provider: row.provider,
    refId: row.refId,
    // security: this decrypts for the caller, so only rows the gate has
    // already verified may reach here.
    content: revealContent(row.content, contentKey),
    metadata:
      typeof row.metadata === 'object' && row.metadata !== null && !Array.isArray(row.metadata)
        ? { ...row.metadata }
        : {},
    distance: Number(row.distance),
    score: Number.isFinite(score) ? score : 0,
    matched: matchKindOf(row),
    keywords: Array.isArray(row.keywords)
      ? row.keywords.filter((keyword): keyword is string => typeof keyword === 'string')
      : [],
    sourceAt: sourceAtIso(row.sourceAt),
  };
}

export interface RecentOptions extends CandidateFilters {
  /** security: whose access the gate verifies. Nothing is disclosed without it. */
  userEmail: string;
  k: number;
  verifiers: ReadonlyMap<string, AccessVerifier>;
  budgetMs?: number;
  log?: VerifierLogger;
}

function sourceKeyOf(row: ChunkCandidate): string {
  const metadata =
    typeof row.metadata === 'object' && row.metadata !== null && !Array.isArray(row.metadata)
      ? row.metadata
      : {};
  const kind = 'kind' in metadata && typeof metadata.kind === 'string' ? metadata.kind : '';
  return `${row.provider}:${kind}`;
}

/**
 * why: with no query yet, a knowledge surface shows what it holds (the most
 * recently dated items) instead of an empty box. With several sources
 * selected this is the newest `k` from each, not the newest k overall.
 * Browsing is a survey, not a ranking: one prolific source would otherwise
 * fill the whole page and the others would read as empty, indistinguishable
 * from not being indexed at all. Search stays a single ranked list, because
 * there the ordering carries real meaning.
 *
 * why: deliberately not `searchKnowledge` with a blank query. An embedding
 * of "" is meaningless, and ordering by its distance would return an
 * arbitrary slice while looking authoritative. No embedder is needed here,
 * so this also works before an org configures one.
 *
 * security: the same ACL gate as search. The index only proposes, and rows
 * the caller cannot open at the source are withheld and counted.
 */
export async function listRecentKnowledge(
  options: RecentOptions
): Promise<Result<KnowledgeSearchResult, 'DB_ERROR'>> {
  const sources = (options.sources ?? []).filter((source) => source.provider.trim());
  const overfetch = Math.max(options.k * 2, options.k + 4);

  // why: the store's listRecent runs one branch per source, each with its
  // own limit, so a quiet source still contributes its newest rows.
  const queryStarted = Date.now();
  const rowsResult = await wrapAsync(
    () =>
      getDataStore().knowledgeChunks.listRecent(
        chunkFilters(options, options.verifiers, options.userEmail),
        overfetch
      ),
    'DB_ERROR' as const
  );
  if (!rowsResult.ok) return rowsResult;
  const queryMs = Date.now() - queryStarted;

  const verifyStarted = Date.now();
  const outcome = await verifyCandidates(
    options.verifiers,
    options.userEmail,
    rowsResult.val,
    (row) => ({ provider: row.provider, refId: row.refId }),
    { budgetMs: options.budgetMs ?? 3_000, log: options.log }
  );
  const verifyMs = Date.now() - verifyStarted;

  // why: the quota is applied after the gate. Applying it first would let
  // withheld rows eat a source's whole allowance and leave it looking empty
  // when it is merely partly restricted.
  const perSource = new Map<string, number>();
  const kept =
    sources.length > 1
      ? outcome.allowed.filter((row) => {
          const key = sourceKeyOf(row);
          const used = perSource.get(key) ?? 0;
          if (used >= options.k) return false;
          perSource.set(key, used + 1);
          return true;
        })
      : outcome.allowed.slice(0, options.k);

  const contentKey = contentKeyOrNull();
  return ok({
    hits: kept.map((row) => toHit(row, contentKey)),
    elided: outcome.elided,
    unverified: outcome.unverified,
    weak: 0,
    timings: { embedMs: 0, queryMs, verifyMs },
  });
}

/**
 * why: reciprocal rank fusion's smoothing constant. 60 is the value the
 * original paper settled on and what every hybrid-search implementation
 * since has used. It makes a first-place rank in one arm worth about the
 * same as a top-few rank in both: a chunk both arms like should beat a
 * chunk only one arm loves.
 */
const RRF_K = 60;

/**
 * why: the per-arm fetch is larger than the old 2k because two things eat
 * into it: the gate denies some, and per-document collapsing folds a long
 * document's several chunks into one slot. It is capped here so a live
 * verifier (Atlassian, SharePoint) is never asked about more refs than it
 * can answer for inside the gate's budget.
 */
const MAX_OVERFETCH = 60;

/**
 * vendor: `hnsw.ef_search` is the size of the candidate list pgvector's
 * HNSW index explores per query, 40 by default, which is already smaller
 * than MAX_OVERFETCH (60). The graph traversal knows nothing of the WHERE
 * clause: it explores neighbours in raw embedding space and checks the
 * filter afterward.
 *
 * why: every search here is filtered (tenant, source, owner, dates and
 * metadata all live in the same WHERE as the vector order), so it needs a
 * larger candidate list to end up with the same number of qualifying rows.
 * At the default a real result can simply never be visited: a query
 * narrowed to one quiet source, or with one noisy source OR-ed in beside
 * it, can silently lose a close match to a denser, irrelevant cluster (a
 * large mailbox, a large ticket backlog). 200 is well above MAX_OVERFETCH
 * so there is headroom for that filter cost, not just enough to cover the
 * LIMIT.
 */
const HNSW_EF_SEARCH = 200;

function documentKeyOf(row: ChunkCandidate): string {
  const hash = row.refId.indexOf('#');
  return `${row.provider}:${hash > 0 ? row.refId.slice(0, hash) : row.refId}`;
}

export async function searchKnowledge(
  options: SearchOptions
): Promise<Result<KnowledgeSearchResult, 'EMBEDDING_FAILED' | 'DB_ERROR'>> {
  const embedStarted = Date.now();
  const embedded = await options.embedder.embed([options.query], 'query');
  if (!embedded.ok) return embedded;
  const embedMs = Date.now() - embedStarted;
  const overfetch = Math.min(MAX_OVERFETCH, Math.max(options.k * 4, options.k + 16));

  // invariant: every narrowing predicate is applied by the store's query,
  // not in a post-fetch filter. It returns only `overfetch` rows per arm,
  // so filtering afterwards would discard most of an already small
  // candidate set and starve the result list. The distance cutoff below is
  // different: it truncates the tail rather than narrowing the set.
  const queryStarted = Date.now();
  const rowsResult = await wrapAsync(
    () =>
      getDataStore().knowledgeChunks.searchHybrid(
        chunkFilters(options, options.verifiers, options.userEmail),
        {
          vector: embedded.val[0] ?? [],
          text: options.query,
          overfetch,
          rrfK: RRF_K,
          lexicalConfig: LEXICAL_CONFIG,
          efSearch: HNSW_EF_SEARCH,
        }
      ),
    'DB_ERROR' as const
  );
  if (!rowsResult.ok) return rowsResult;
  const queryMs = Date.now() - queryStarted;

  const maxDistance =
    typeof options.maxDistance === 'number' &&
    Number.isFinite(options.maxDistance) &&
    options.maxDistance > 0
      ? options.maxDistance
      : null;

  // security: rows beyond the relevance cutoff are counted only after the
  // access gate, so the figure never includes a document the reader may
  // not see.
  const weakRows: (typeof rowsResult.val)[number][] = [];
  const seenDocuments = new Set<string>();
  const candidates = rowsResult.val.filter((row) => {
    if (
      options.excludeRef &&
      row.provider === options.excludeRef.provider &&
      row.refId === options.excludeRef.refId
    ) {
      return false;
    }
    // why: the cutoff applies to what the vector alone proposed. A lexical
    // match vouches for a row whatever its distance, which is the case the
    // lexical arm exists for.
    if (maxDistance !== null && row.lexicalHit !== true && row.distance > maxDistance) {
      weakRows.push(row);
      return false;
    }
    if (options.perDocument) {
      const key = documentKeyOf(row);
      if (seenDocuments.has(key)) return false;
      seenDocuments.add(key);
    }
    return true;
  });

  const verifyStarted = Date.now();
  const outcome = await verifyCandidates(
    options.verifiers,
    options.userEmail,
    candidates,
    (row) => ({ provider: row.provider, refId: row.refId }),
    { budgetMs: options.budgetMs ?? 3_000, log: options.log }
  );
  const weak =
    weakRows.length === 0
      ? 0
      : (
          await verifyCandidates(
            options.verifiers,
            options.userEmail,
            weakRows,
            (row) => ({ provider: row.provider, refId: row.refId }),
            { budgetMs: options.budgetMs ?? 3_000, log: options.log }
          )
        ).allowed.length;
  const verifyMs = Date.now() - verifyStarted;

  const contentKey = contentKeyOrNull();
  return ok({
    hits: outcome.allowed.slice(0, options.k).map((row) => toHit(row, contentKey)),
    elided: outcome.elided,
    unverified: outcome.unverified,
    weak,
    timings: { embedMs, queryMs, verifyMs },
  });
}

export {
  compileMetadataFilter,
  splitQuery,
  FREE_TEXT_KEY,
  type MetadataFilterExpr,
  type MetadataFilterOperator,
  type MetadataFilterToken,
} from './metadata-filter';
