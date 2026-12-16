/**
 * invariant: a page's content is kept as the sealed text the worker hands
 * in. Sealing, opening and validating a recipe's shape are the worker's.
 * Timestamps are the caller's (`at`).
 *
 * security: every per-caller read names the subject. The crawler's own
 * bookkeeping goes by crawl id, and the sweeps read across callers.
 */

export interface SandboxCrawlRecord {
  id: string;
  subject: string;
  recipeName: string | null;
  /** invariant: JSON, as stored. */
  recipe: unknown;
  /** invariant: as stored: 'queued', 'running', 'completed', 'stopped' or 'failed'. */
  status: string;
  /** invariant: the pages still to visit, JSON as stored. */
  queue: unknown;
  pagesDone: number;
  pagesFailed: number;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
}

export interface SandboxCrawlPageRecord {
  url: string;
  seq: number;
  depth: number;
  status: string;
  title: string | null;
  /** invariant: sealed; null when none was kept. */
  content: string | null;
  textChars: number;
  tableCount: number;
  error: string | null;
}

export interface SandboxCrawlRecipeRecord {
  name: string;
  recipe: unknown;
  lastCrawlId: string | null;
  updatedAt: Date;
}

export interface SandboxCrawlStore {
  /** invariant: starts 'queued'; `id` is generated unless given. */
  create(crawl: {
    id?: string;
    subject: string;
    recipeName: string | null;
    recipe: unknown;
    queue: unknown;
    expiresAt: Date;
  }): Promise<SandboxCrawlRecord>;
  get(subject: string, id: string): Promise<SandboxCrawlRecord | null>;
  /** security: by id alone: the crawler's own read of a crawl it is running. */
  getById(id: string): Promise<SandboxCrawlRecord | null>;
  /** invariant: newest first, ties by id. */
  list(subject: string, limit: number): Promise<SandboxCrawlRecord[]>;
  /**
   * invariant: moves only from one of `from`; false when the crawl was in no
   * such state.
   */
  transition(
    id: string,
    from: string[],
    to: string,
    change: { at: Date; finishedAt: Date | null; error?: string | null }
  ): Promise<boolean>;

  progress(
    id: string,
    update: { queue: unknown; done: number; failed: number; at: Date }
  ): Promise<void>;
  /** invariant: the crawl is requeued and its error cleared. */
  extend(id: string, recipe: unknown, at: Date): Promise<void>;
  /** invariant: a later visit to a URL replaces what the earlier one recorded. */
  putPage(crawlId: string, page: SandboxCrawlPageRecord, at: Date): Promise<void>;
  /** invariant: sorted. */
  visitedUrls(crawlId: string): Promise<string[]>;
  /**
   * invariant: by seq, ties by url.
   *
   * security: nothing when the crawl is not the subject's.
   */
  pages(
    subject: string,
    crawlId: string,
    query: { urls?: string[]; offset: number; limit: number }
  ): Promise<SandboxCrawlPageRecord[]>;
  /** invariant: a recipe saved before under the name is replaced. */
  saveRecipe(
    subject: string,
    name: string,
    recipe: unknown,
    crawlId: string | null,
    at: Date
  ): Promise<void>;
  recipe(subject: string, name: string): Promise<SandboxCrawlRecipeRecord | null>;
  /** invariant: most recently saved first, ties by name. */
  recipes(subject: string): Promise<SandboxCrawlRecipeRecord[]>;
  /**
   * invariant: only crawls queued or running and untouched since `olderThan`
   * are stopped; answers how many.
   */
  releaseStale(olderThan: Date, change: { error: string; at: Date }): Promise<number>;
  /** invariant: an expired crawl takes its pages with it. */
  sweepExpired(now: Date): Promise<number>;
}
