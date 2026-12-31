/**
 * A person's knowledge sources: the Jira projects, Confluence spaces and
 * SharePoint libraries they took up (their `content_watches` rows), what
 * that lets their search find, and taking one away again.
 *
 * A source is indexed once however many people have it, so membership is
 * what makes it somebody's: search proposes a source's items only to the
 * people who added it, and Renkei's copy goes when the last of them
 * removes it.
 */

import { getDataStore, type MemberScope } from '@renkei/db';
import {
  FILE_KNOWLEDGE_PROVIDER,
  SHARE_KNOWLEDGE_PROVIDER,
  deleteChunksByMetadata,
} from '@renkei/knowledge';
import { embeddingJobsQueue } from '@renkei/queue';
import { QUEUED_SCOPE_PATH } from '@/lib/knowledge-queued-scope';
import {
  listWatches,
  type WatchProvider,
  type WatchRecord,
  type WatchScopeType,
} from '@/lib/mcp-tools/content-watches';

const PROVIDERS: readonly WatchProvider[] = ['jira', 'confluence', 'sharepoint'];

export const SCOPE_TYPE: Record<WatchProvider, WatchScopeType> = {
  jira: 'project',
  confluence: 'space',
  // A SharePoint document library and a personal OneDrive are the same thing
  // to Graph, and the scope key is the driveId for both.
  sharepoint: 'drive',
};

/** Where each poller records, on an indexed item, the source it came from. */
export const SCOPE_METADATA_KEY: Record<WatchProvider, string> = {
  jira: 'projectKey',
  confluence: 'spaceId',
  sharepoint: 'scopeKey',
};

export type SourceRecord = WatchRecord & { provider: WatchProvider };

/**
 * Every source a person has, each naming its provider, with what is
 * indexed and queued of it: the Sources tab's one read, made by its page
 * on the server and by GET /api/watches when the list is read again.
 */
export async function listSources(
  subject: string
): Promise<{ ok: true; sources: SourceRecord[] } | { ok: false; error: string }> {
  const lists = await Promise.all(
    PROVIDERS.map((provider) => listWatches({ subject, accountId: '' }, provider))
  );
  const sources: SourceRecord[] = [];
  for (const [index, list] of lists.entries()) {
    if (!list.ok) return { ok: false, error: list.error };
    sources.push(...list.watches.map((watch) => ({ ...watch, provider: PROVIDERS[index] })));
  }
  return { ok: true, sources };
}

/** The kind of job each provider's poller queues for a source's items. */
const QUEUED_TYPE: Record<WatchProvider, string> = {
  jira: 'ingest.object',
  confluence: 'ingest.object',
  sharepoint: 'ingest.document',
};

export function isWatchProvider(value: unknown): value is WatchProvider {
  return value === 'jira' || value === 'confluence' || value === 'sharepoint';
}

/** How many files shared with a person their search proposes, newest shares first. */
const MAX_SHARED_FILES = 1000;

/** Pure: the sources each provider's search is kept to, from the keys a person has. */
export function memberScopesOf(
  watches: readonly { provider: string; scopeKey: string }[]
): MemberScope[] {
  return PROVIDERS.map((provider) => ({
    provider,
    values: watches.filter((watch) => watch.provider === provider).map((watch) => watch.scopeKey),
  }));
}

/**
 * What this person's search may propose from Jira, Confluence and
 * SharePoint: the sources they have, stopped ones included (stopping only
 * ends the reading). All three providers are always named, so someone
 * with no source of a provider is proposed nothing from it. Files are
 * proposed by owner, a person's own, and one by one where somebody shared
 * a file with them; a network share's files, by the shares the person has
 * connected (whether they see a given file is asked of the share when it
 * is shown).
 */
export async function memberScopesFor(subject: string): Promise<MemberScope[]> {
  if (!subject) {
    return [
      ...memberScopesOf([]),
      { provider: FILE_KNOWLEDGE_PROVIDER, values: [] },
      { provider: SHARE_KNOWLEDGE_PROVIDER, values: [] },
    ];
  }
  const store = getDataStore();
  const [watches, shared, shares] = await Promise.all([
    store.contentWatches.listForSubject(subject),
    store.resourceGrants.listForGrantee(subject, 'artifact'),
    store.fileShares.listWithConnection(subject),
  ]);
  return [
    ...memberScopesOf(watches),
    {
      provider: FILE_KNOWLEDGE_PROVIDER,
      values: [subject],
      // The newest shares when there are more than a query should carry.
      refIds: shared.slice(-MAX_SHARED_FILES).map((grant) => grant.resourceId),
    },
    {
      provider: SHARE_KNOWLEDGE_PROVIDER,
      values: shares.filter((row) => row.connection !== null).map((row) => row.share.id),
    },
  ];
}

export type PurgeResult =
  | { ok: true; purged: number; discarded: number }
  | { ok: false; step: 'indexed' | 'queued'; purged: number; error: string };

/**
 * Clear Renkei's copy of a source: its indexed items, then the work still
 * queued for it. Both, because a queued message does not know its content
 * went stale: left in place it writes back every item just cleared.
 * Nothing is written to the tool itself.
 */
export async function purgeSource(provider: WatchProvider, scopeKey: string): Promise<PurgeResult> {
  const purged = await deleteChunksByMetadata(provider, SCOPE_METADATA_KEY[provider], scopeKey);
  if (!purged.ok) {
    return {
      ok: false,
      step: 'indexed',
      purged: 0,
      error: purged.err.message ?? purged.err.type,
    };
  }
  const discarded = await embeddingJobsQueue().purger.discardPending(QUEUED_TYPE[provider], [
    { path: ['provider'], value: provider },
    { path: [...QUEUED_SCOPE_PATH[provider]], value: scopeKey },
  ]);
  if (!discarded.ok) {
    return {
      ok: false,
      step: 'queued',
      purged: purged.val,
      error: discarded.err.message ?? discarded.err.type,
    };
  }
  return { ok: true, purged: purged.val, discarded: discarded.val };
}

export interface RemovedSource {
  /** Whether the person had it at all. */
  found: boolean;
  /** Set when theirs was the last: what became of Renkei's copy. */
  purge: PurgeResult | null;
}

/**
 * Take a source out of one person's knowledge. Their search stops finding
 * it at once; when nobody else has it, Renkei's copy is deleted too.
 * Whether anyone else has it is not something the caller is told to show.
 */
export async function removeSource(
  subject: string,
  provider: WatchProvider,
  scopeKey: string
): Promise<RemovedSource> {
  const { removed, left } = await getDataStore().contentWatches.remove(subject, {
    provider,
    scopeType: SCOPE_TYPE[provider],
    scopeKey,
  });
  if (removed === 0) return { found: false, purge: null };
  return { found: true, purge: left === 0 ? await purgeSource(provider, scopeKey) : null };
}
