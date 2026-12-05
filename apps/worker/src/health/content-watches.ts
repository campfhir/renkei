/**
 * Periodic polling of every watched content scope — Jira projects,
 * Confluence spaces, and SharePoint/OneDrive document libraries.
 *
 * Unlike the Microsoft subscription sweep, this is not repair — it is the
 * ONLY way this content stays fresh. Atlassian offers a plain OAuth app no
 * push mechanism for either product (see atlassian-watch.ts), and drives are
 * polled by choice: Graph drive subscriptions exist, but they would bind a
 * shared library's freshness to one user's notification URL, which stops
 * working the day that person leaves. RENKEI.md files SharePoint under
 * poll/delta sync for the same reason, and documents change on human
 * timescales.
 *
 * The outer cadence is a fixed constant like its sibling sweeps, but the
 * real due-time lives per WATCH ROW: the sweep gate is evaluated before any
 * tenant is known, so it cannot express a per-org or per-watch interval.
 * Each row's `last_synced_at` decides whether it runs this pass.
 *
 * A source is read once a round however many people have it, with the
 * connection of one of them. When that connection cannot read it (the
 * person left, the grant was revoked or expired) the next person's is
 * tried in the same round, and the one that failed goes to the back until
 * it reads again, so a source stays fresh while anybody who has it can
 * still reach it, and nobody has to repair anything. Only when none of
 * the connections tried could read it is the failure put on the source.
 * One broken source must not stall polling for every other.
 */

import { getDataStore, type ContentSourceDue } from '@renkei/db';
import { actorFields, actorForAccount } from '../log-actor';
import { summariseTitles } from '../log-titles';
import { getOrgSettings } from '@renkei/settings';
import { ATLASSIAN, ATLASSIAN_CONFLUENCE } from '@renkei/provider-grants';
import { logger } from '../logger';
import { resolveAtlassianAccess } from '../handlers/atlassian-access';
import { runWatchSync, type WatchRow } from '../handlers/atlassian-watch';
import { resolveMicrosoftAccess } from '../handlers/microsoft-access';
import { runDriveWatchSync } from '../handlers/sharepoint-watch';

const COMPONENT = 'content/watch-sweep';

/** How often the sweep itself wakes; per-row due-time does the real pacing. */
export const CONTENT_WATCH_INTERVAL_MS = 5 * 60_000;

/**
 * The floor of the per-org poll dial (`contentPollMinutes`): candidates are
 * fetched due-by-the-floor, then filtered per tenant against its own
 * setting — the sweep gate runs before any tenant is known, so the org dial
 * can only be applied after the rows are in hand.
 */
const MIN_WATCH_DUE_MS = 5 * 60_000;

/** Sources polled per pass, so a large org can't monopolize one sweep. */
const MAX_SOURCES_PER_PASS = 25;

/**
 * Connections tried on one source in one round. A source nobody can read
 * (deleted at the vendor, the vendor down) fails for each, so this bounds
 * what it costs; the ones not reached come forward in later rounds.
 */
const MAX_READERS_PER_ROUND = 3;

/**
 * What a person sees on a source nobody's connection could read. It names
 * no one and quotes no vendor error: the reader may be somebody else, and
 * who else has a source is not theirs to know. The cause is in the log.
 */
export const UNREADABLE_SOURCE = 'No connection could read this source.';

/** The grant provider a watch's content lives behind. */
function grantProviderFor(watchProvider: string): string {
  return watchProvider === 'confluence' ? ATLASSIAN_CONFLUENCE : ATLASSIAN;
}

/** One connection's read of a source; throws when it cannot read. */
async function readSource(watch: WatchRow): Promise<{ items: number; titles: string[] } | null> {
  if (watch.provider === 'sharepoint') {
    await runDriveWatchSync(await resolveMicrosoftAccess(watch.account_id), watch);
    return null;
  }
  const access = await resolveAtlassianAccess(watch.account_id, grantProviderFor(watch.provider));
  return runWatchSync(access, watch);
}

export async function sweepContentWatches(): Promise<void> {
  const store = getDataStore();

  const now = Date.now();
  let candidates: ContentSourceDue[];
  try {
    // Never-synced sources come first: one just added should start
    // indexing without waiting out a full interval.
    candidates = await store.contentWatches.listDue(
      new Date(now - MIN_WATCH_DUE_MS),
      MAX_SOURCES_PER_PASS
    );
  } catch (error) {
    logger.error(
      'the content sources due for polling could not be listed; this pass polled nothing: {error}',
      {
        component: COMPONENT,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return;
  }
  if (candidates.length === 0) return;

  // The org dial: contentPollMinutes decides how stale sources may get.
  // Read once per pass. An unreadable settings row falls back to the
  // floor: polling too often beats silently never.
  const settings = await getOrgSettings();
  const dueMs = (settings.ok ? Math.max(5, settings.val.contentPollMinutes) : 5) * 60_000;
  const sources = candidates.filter(
    (source) => source.lastSyncedAt === null || source.lastSyncedAt.getTime() < now - dueMs
  );

  if (sources.length === 0) return;
  logger.debug('polling {count} content source(s) that are due', {
    component: COMPONENT,
    count: sources.length,
  });

  for (const source of sources) {
    // The NAME, not the id: "349536260" tells a reader nothing, and the
    // watch row already carries the label the UI shows. The id stays in
    // the metadata, where searching for it still works.
    const scope = source.scopeLabel ?? source.scopeKey;
    const readers = source.readers.slice(0, MAX_READERS_PER_ROUND);

    for (const [index, reader] of readers.entries()) {
      const watch: WatchRow = {
        id: reader.id,
        provider: source.provider,
        account_id: reader.accountId,
        scope_type: source.scopeType,
        scope_key: source.scopeKey,
        scope_label: source.scopeLabel,
        cursor: source.cursor,
      };
      // The grant behind this reader names the person whose credential the
      // source is read with this round.
      const actor = await actorForAccount(reader.accountId);
      const about = {
        component: COMPONENT,
        provider: source.provider,
        scope,
        scopeKey: source.scopeKey,
        ...actorFields(actor),
        accountId: reader.accountId,
      };
      try {
        const result = await readSource(watch);
        if (result && result.items > 0) {
          logger.info(
            'the {provider} source "{scope}" was read with {actor}\'s connection and took in {items} item(s): {documents}',
            {
              ...about,
              items: result.items,
              // What was taken in, by name. A count and a space label cannot
              // answer "did my page make it in?"; the titles can, and the
              // handler already had them.
              titles: result.titles,
              documents: summariseTitles(result.titles, result.items),
            }
          );
        } else if (result) {
          // A poll that found nothing is the normal case and says nothing;
          // at info it drowns the log in rows nobody can act on.
          logger.debug(
            'the {provider} source "{scope}" was read with {actor}\'s connection and had nothing new',
            about
          );
        }
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const last = index === readers.length - 1;
        logger.warn(
          last
            ? 'the {provider} source "{scope}" could not be read with {actor}\'s connection, the last of {tried} tried this round; the failure is recorded on the source and it is tried again next interval: {error}'
            : 'the {provider} source "{scope}" could not be read with {actor}\'s connection; the next person\'s who has the source is tried now: {error}',
          { ...about, tried: readers.length, error: message }
        );
        try {
          // To the back of the source's readers until it reads again.
          await store.contentWatches.recordReaderFailure(reader.id);
          // On the source only when nobody's connection read it, so it
          // shows on the Sources tab rather than living only in worker
          // logs. last_synced_at advances even so: a persistently broken
          // source is retried on the normal cadence instead of every pass.
          if (last) await store.contentWatches.recordSyncFailure(reader.id, UNREADABLE_SOURCE);
        } catch (recordError) {
          // The row update failing is not worth failing the sweep over.
          logger.warn(
            'the failure to read the {provider} source "{scope}" with {actor}\'s connection could not be recorded; the same connection is tried first again next pass: {error}',
            {
              ...about,
              error: recordError instanceof Error ? recordError.message : String(recordError),
            }
          );
        }
      }
    }
  }
}
