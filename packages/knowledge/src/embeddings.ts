/**
 * why: models live outside Renkei (RENKEI.md Decision #8), so the provider
 * is an OpenAI-compatible /embeddings endpoint whose base URL, model and
 * API key are org connector configuration in the database (Decision #19).
 *
 * invariant: unconfigured means the knowledge layer is off for that org,
 * never an error.
 *
 * why: the same connector row carries the per-model calibration (the
 * instruction prefixes for asymmetric models, and the distance past which a
 * match is not worth showing) because those are facts about the model:
 * change the model, and every one of them changes with it.
 */

import { loadKeyring } from '@renkei/crypto';
import { readConnectorConfigCached } from '@renkei/connector-config';
import { LaneLimiter, RateLimitTimeoutError, type RequestLane } from '@renkei/rate-limit';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { isRecord } from '@renkei/guards';

export const EMBEDDINGS_CONNECTOR = 'embeddings';

/**
 * why: the same bound the connector clients use (see connector-webex's
 * client.ts). The provider URL is org configuration pointing at arbitrary
 * infrastructure, which makes it the most likely fetch in the system to
 * hang, and an unbounded hang here once wedged the worker's whole event
 * loop.
 */
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * why: a live search waits on this queue before it even reaches the
 * provider. Without a ceiling, a deep queue (an undersized bucket, or a
 * burst bigger than capacity was sized for) becomes an open-ended hang,
 * which is worse than a clear failure: a person or agent waiting on a live
 * call cannot tell "still working" from "stuck". The background lane is not
 * time-bounded: nothing waits on bulk reindex work live, so it should keep
 * queuing rather than abandon partially completed work.
 */
const INTERACTIVE_QUEUE_TIMEOUT_MS = 10_000;

/**
 * why: process-scoped and split by lane like every other connector client
 * (see connector-webex's client.ts). A bulk reindex link embeds up to 128
 * rows (two 64-text requests) with nothing pacing the next link, so a large
 * run can fire requests far faster than the live search path
 * (searchKnowledge) ever would, and faster than most providers' embeddings
 * rate limits allow. `passage` (ingest and reindex) takes the background
 * lane so that a person's live search never queues behind a bulk run.
 *
 * why: every `search_knowledge` call, every agent's read path, waits on the
 * interactive lane, so its size has to track how many searches run at once
 * org-wide. It was raised 5x (20→100 burst, 10→50/sec refill) for
 * organizations where many agents search concurrently. An endpoint that
 * cannot sustain that rate answers with 429s (surfaced as EMBEDDING_FAILED)
 * instead of the queue silently growing: a visible failure beats an
 * invisible multi-minute wait. Tune down for a smaller org or a lower-tier
 * provider.
 */
const limiter = new LaneLimiter({
  interactive: { capacity: 100, refillPerSecond: 50 },
  background: { capacity: 20, refillPerSecond: 3 },
});

function laneOf(purpose: EmbeddingPurpose): RequestLane {
  return purpose === 'query' ? 'interactive' : 'background';
}

function queueTimeoutFor(purpose: EmbeddingPurpose): number | undefined {
  return purpose === 'query' ? INTERACTIVE_QUEUE_TIMEOUT_MS : undefined;
}

/** vendor: pgvector takes a vector as the text literal '[0.1,0.2,…]'. */
export function vectorLiteral(vector: readonly number[]): string {
  return `[${vector.join(',')}]`;
}

/**
 * vendor: asymmetric models (e5, bge, nomic, mxbai served through an
 * OpenAI-compatible endpoint) embed a query and a passage differently and
 * expect a prefix saying which is which. Without it they still answer, just
 * worse, and nothing reports why. Symmetric models ignore the distinction,
 * so the default prefixes are empty.
 */
export type EmbeddingPurpose = 'query' | 'passage';

export interface EmbeddingProvider {
  embed(
    texts: readonly string[],
    purpose?: EmbeddingPurpose
  ): Promise<Result<number[][], 'EMBEDDING_FAILED'>>;
}

export interface EmbeddingOptions {
  timeoutMs?: number;
  /** example: `query: ` for e5, `search_query: ` for nomic. Prepended verbatim. */
  queryPrefix?: string;
  /** example: `passage: `, `search_document: `. Prepended verbatim. */
  passagePrefix?: string;
}

export class OpenAiCompatibleEmbeddings implements EmbeddingProvider {
  private readonly timeoutMs: number;
  private readonly queryPrefix: string;
  private readonly passagePrefix: string;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly model: string,
    options: EmbeddingOptions = {}
  ) {
    this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
    this.queryPrefix = options.queryPrefix ?? '';
    this.passagePrefix = options.passagePrefix ?? '';
  }

  async embed(
    texts: readonly string[],
    purpose: EmbeddingPurpose = 'passage'
  ): Promise<Result<number[][], 'EMBEDDING_FAILED'>> {
    if (texts.length === 0) return ok([]);

    const prefix = purpose === 'query' ? this.queryPrefix : this.passagePrefix;
    const input = prefix ? texts.map((text) => `${prefix}${text}`) : [...texts];

    try {
      await limiter.take(laneOf(purpose), queueTimeoutFor(purpose));
    } catch (error) {
      if (error instanceof RateLimitTimeoutError) {
        return err('EMBEDDING_FAILED' as const, { message: error.message });
      }
      throw error;
    }

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({ model: this.model, input }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return err('EMBEDDING_FAILED' as const, {
        message: timedOut
          ? `embeddings endpoint timed out after ${this.timeoutMs}ms`
          : `embeddings endpoint unreachable: ${error instanceof Error ? error.message : String(error)}`,
      });
    }

    if (!response.ok) {
      // why: the status rides in `cause` (typed `unknown`, so it fits
      // without widening the shared Err type). The reindex handler, telling
      // a transient 429 from a broken endpoint, can then branch on the real
      // code instead of parsing it back out of the message.
      const text = await response.text().catch(() => '');
      return err('EMBEDDING_FAILED' as const, {
        message: `embeddings endpoint returned ${response.status}${
          text.trim() ? `: ${text.trim().slice(0, 300)}` : ''
        }`,
        cause: response.status,
      });
    }

    const body: unknown = await response.json().catch(() => null);
    if (!isRecord(body) || !Array.isArray(body.data)) {
      return err('EMBEDDING_FAILED' as const, { message: 'malformed embeddings response' });
    }

    const vectors: number[][] = [];
    for (const entry of body.data) {
      if (!isRecord(entry) || !Array.isArray(entry.embedding)) {
        return err('EMBEDDING_FAILED' as const, { message: 'malformed embedding entry' });
      }
      const vector = entry.embedding.filter((v): v is number => typeof v === 'number');
      if (vector.length !== entry.embedding.length || vector.length === 0) {
        return err('EMBEDDING_FAILED' as const, { message: 'non-numeric embedding entry' });
      }
      vectors.push(vector);
    }
    if (vectors.length !== texts.length) {
      return err('EMBEDDING_FAILED' as const, {
        message: `expected ${texts.length} embeddings, got ${vectors.length}`,
      });
    }

    return ok(vectors);
  }
}

/**
 * invariant: `maxDistance` null means "no cutoff": every candidate the
 * vector proposes is a result, however far.
 *
 * why: that pre-calibration behaviour stays the default because a wrong
 * cutoff hides real answers while a missing one only adds weak ones.
 */
export interface KnowledgeTuning {
  /** invariant: the cosine distance past which a semantic-only candidate is dropped and counted as weak. */
  maxDistance: number | null;
}

export interface KnowledgeProvider extends KnowledgeTuning {
  embedder: EmbeddingProvider;
}

/** invariant: anything but a finite positive number is "not configured", so null. */
export function parseMaxDistance(value: unknown): number | null {
  const numeric =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function prefixSetting(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * invariant: null when the org has not provisioned an embedding provider,
 * or has disabled it. Callers then skip indexing and enrichment.
 */
export async function resolveKnowledge(): Promise<KnowledgeProvider | null> {
  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyResult.ok) return null;

  const configResult = await readConnectorConfigCached(EMBEDDINGS_CONNECTOR, keyResult.val);
  if (!configResult.ok) return null;
  const config = configResult.val;
  if (!config || !config.enabled) return null;

  const baseUrl = config.settings.baseUrl;
  const model = config.settings.model;
  const apiKey = config.secrets.apiKey;
  if (typeof baseUrl !== 'string' || !baseUrl || typeof model !== 'string' || !model || !apiKey) {
    return null;
  }

  return {
    embedder: new OpenAiCompatibleEmbeddings(baseUrl, apiKey, model, {
      queryPrefix: prefixSetting(config.settings.queryPrefix),
      passagePrefix: prefixSetting(config.settings.passagePrefix),
    }),
    maxDistance: parseMaxDistance(config.settings.maxDistance),
  };
}

export async function resolveEmbeddingProvider(): Promise<EmbeddingProvider | null> {
  const resolved = await resolveKnowledge();
  return resolved ? resolved.embedder : null;
}
