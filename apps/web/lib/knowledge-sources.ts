/**
 * invariant: a source (a Jira project, Confluence space or SharePoint
 * library a person took up, their `content_watches` rows) is indexed once
 * however many people have it, so membership is what makes it somebody's.
 * Search proposes a source's items only to the people who added it, and
 * Renkei's copy goes when the last of them removes it.
 */

import { getDataStore, type MemberScope } from '@renkei/db';
import { deleteChunksByMetadata } from '@renkei/knowledge';
import { embeddingJobsQueue } from '@renkei/queue';
import type { WatchProvider, WatchScopeType } from '@/lib/mcp-tools/content-watches';

const PROVIDERS: readonly WatchProvider[] = ['jira', 'confluence', 'sharepoint'];

export const SCOPE_TYPE: Record<WatchProvider, WatchScopeType> = {
  jira: 'project',
  confluence: 'space',
  // vendor: a SharePoint document library and a personal OneDrive are the
  // same thing to Graph, and the scope key is the driveId for both.
  sharepoint: 'drive',
};

/** invariant: the metadata key each poller records, on an indexed item, the source it came from under. */
export const SCOPE_METADATA_KEY: Record<WatchProvider, string> = {
  jira: 'projectKey',
  confluence: 'spaceId',
  sharepoint: 'scopeKey',
};

/**
 * invariant: Jira and Confluence enqueue `ingest.object` messages carrying
 * the extracted content, with the scope under `metadata`. SharePoint
 * enqueues `ingest.document`, an identifier (the bytes are downloaded
 * later), with its scope key at the top level of the payload.
 *
 * why: matching SharePoint on ['metadata','scopeKey'] finds nothing,
 * reports zero discarded, and lets the backlog write back everything that
 * was just cleared.
 */
const QUEUED_WORK: Record<WatchProvider, { type: string; scopePath: string[] }> = {
  jira: { type: 'ingest.object', scopePath: ['metadata', 'projectKey'] },
  confluence: { type: 'ingest.object', scopePath: ['metadata', 'spaceId'] },
  sharepoint: { type: 'ingest.document', scopePath: ['scopeKey'] },
};

export function isWatchProvider(value: unknown): value is WatchProvider {
  return value === 'jira' || value === 'confluence' || value === 'sharepoint';
}

export function memberScopesOf(
  watches: readonly { provider: string; scopeKey: string }[]
): MemberScope[] {
  return PROVIDERS.map((provider) => ({
    provider,
    key: SCOPE_METADATA_KEY[provider],
    values: watches.filter((watch) => watch.provider === provider).map((watch) => watch.scopeKey),
  }));
}

/**
 * invariant: search may propose from the sources a person has, stopped
 * ones included (stopping only ends the reading). All three providers are
 * always named, so someone with no source of a provider is proposed
 * nothing from it.
 */
export async function memberScopesFor(subject: string): Promise<MemberScope[]> {
  return memberScopesOf(await getDataStore().contentWatches.listForSubject(subject));
}

export type PurgeResult =
  | { ok: true; purged: number; discarded: number }
  | { ok: false; step: 'indexed' | 'queued'; purged: number; error: string };

/**
 * why: both the indexed items and the work still queued are cleared,
 * because a queued message does not know its content went stale: left in
 * place it writes back every item just cleared.
 *
 * invariant: nothing is written to the tool itself.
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
  const queued = QUEUED_WORK[provider];
  const discarded = await embeddingJobsQueue().purger.discardPending(queued.type, [
    { path: ['provider'], value: provider },
    { path: queued.scopePath, value: scopeKey },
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
  found: boolean;
  /** invariant: set when theirs was the last: what became of Renkei's copy. */
  purge: PurgeResult | null;
}

/**
 * invariant: the person's search stops finding the source at once; when
 * nobody else has it, Renkei's copy is deleted too.
 *
 * security: whether anyone else has it is not something the caller is
 * told to show.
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
