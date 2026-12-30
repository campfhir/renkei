/**
 * Chat hygiene, five sweeps in one module.
 *
 * The janitor: a turn's runner heartbeats its row every few hundred
 * milliseconds while it works, so a `running` turn whose heartbeat is
 * minutes old belongs to a process that died. It is marked interrupted
 * — with its still-streaming reply — so the chat accepts a new turn (the
 * partial unique index only counts `running`) and the person sees what
 * happened instead of a spinner that never stops.
 *
 * Abandoned starts: "+ New" creates its chat before anything is said in
 * it, so one still empty a day later was opened and walked away from. It
 * goes only if there is nothing in it at all — no message, no attachment
 * — which is why this never touches a blob; an empty chat someone
 * uploaded into waits for the org's retention like any other.
 *
 * Temporary chats: one started as temporary (apps/web/lib/chat/temporary.ts)
 * is deleted — not archived — once it has sat untouched for a day, with
 * its attachments' bytes first, the way retention deletes. It runs ahead
 * of auto-archive, so a temporary chat is never archived instead. Skipped
 * while the chat has a reply running.
 *
 * Auto-archive: a person's chat_archive preference archives their chats
 * once they have sat untouched for that long. It runs ahead of retention
 * in the same sweep, and its window is capped at the org's retention, so
 * a chat is archived before it can be pruned, never after. Skipped while
 * the chat has a reply running.
 *
 * Retention: the org's chatRetentionDays (0 = keep). Bytes go before rows
 * — an attachment whose object could not be deleted keeps its row so a
 * later sweep can try again, and nothing in the store is ever orphaned
 * by a row that vanished first.
 *
 * Orphaned grants: resource_access_grants has no foreign key to the
 * polymorphic resource it names; the app deletes grants with their
 * resource, and this catches whatever a crash between the two left. The
 * same goes for a chat's encryption key (resource_keys, migration 133):
 * deleted with the chat, pruned here when that did not land.
 */

import { actorAttrs, getDataStore } from '@renkei/db';
import { resolveTenantBlobStore, type BlobStore } from '@renkei/blob-store';
import { getOrgSettings } from '@renkei/settings';
import { delegateClient } from '@renkei/delegate-client';
import { CHAT_ARCHIVE_KEY, effectiveArchiveDays, parseChatArchivePrefs } from '@renkei/user-prefs';
import { logger } from './logger';

export const CHAT_JANITOR_INTERVAL_MS = 5 * 60_000;
export const CHAT_RETENTION_INTERVAL_MS = 15 * 60_000;

/** Well past the runner's heartbeat cadence; a healthy turn never trips this. */
const STALE_MINUTES = 15;
const RETENTION_BATCH = 500;
/** Long enough for anyone to come back to a chat they opened and left. */
const ABANDONED_CHAT_HOURS = 24;
/** apps/web/lib/chat/temporary.ts TEMPORARY_CHAT_IDLE_HOURS, which the chat says. */
const TEMPORARY_CHAT_HOURS = 24;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function createChatTurnJanitor() {
  return async function sweep(): Promise<void> {
    // staleSince/stage are the turn as it was before the store wrote over
    // it, so the log says how long it had actually been stuck, doing what.
    const stale = await getDataStore().chatThreads.interruptStaleTurns(
      new Date(Date.now() - STALE_MINUTES * MINUTE_MS),
      'The reply stopped unexpectedly and did not finish.'
    );
    for (const row of stale) {
      // The turn row names only its chat; the chat names the person.
      const chat = await getDataStore()
        .chats.get(row.chatId)
        .catch(() => null);
      logger.warn(
        'a reply in a chat of {actor} had not moved for {staleSinceMinutes} minutes ({stage}); the turn was marked interrupted and the chat says the reply stopped',
        {
          component: 'worker-agents/chat-janitor',
          ...(await actorAttrs(chat?.ownerSubject)),
          turnId: row.id,
          chatId: row.chatId,
          stage: row.stage ?? 'between rounds',
          staleSinceMinutes: Math.round((Date.now() - row.staleSince.getTime()) / MINUTE_MS),
        }
      );
    }
  };
}

export function createChatRetentionSweep(store: () => Promise<BlobStore | null> = blobStore) {
  return async function sweep(): Promise<void> {
    await deleteAbandonedChats();
    await expungeArchivedOnce(store);
    // Before archiving: a temporary chat goes, it is never archived.
    await deleteTemporaryChats(store);
    const settings = await getOrgSettings();
    // Archiving runs ahead of pruning: a chat a person has set to archive
    // is archived before retention can delete it.
    await archiveIdleChats(settings.ok ? settings.val.chatRetentionDays : 0, store);
    if (settings.ok && settings.val.chatRetentionDays > 0) {
      const days = settings.val.chatRetentionDays;
      const chatIds = await getDataStore().chats.listIdsUpdatedBefore(
        new Date(Date.now() - days * DAY_MS),
        RETENTION_BATCH
      );
      const deletable =
        chatIds.length > 0 ? await deleteAttachmentBlobs(chatIds, await store()) : [];
      if (deletable.length > 0) {
        await getDataStore().chats.deleteMany(deletable);
        await getDataStore().resourceGrants.deleteForResources('chat', deletable);
        logger.info(
          "retention deleted {count} chat(s) idle past the organization's {days}-day window, attachments included",
          {
            component: 'worker-agents/chat-retention',
            count: deletable.length,
            days,
          }
        );
      }
    }
    await pruneOrphanGrants();
  };
}

/** Empty chats past the grace period; their grants go with the orphan prune. */
async function deleteAbandonedChats(): Promise<void> {
  const deleted = await getDataStore().chats.deleteAbandoned(
    new Date(Date.now() - ABANDONED_CHAT_HOURS * HOUR_MS)
  );
  if (deleted.length === 0) return;
  logger.info('deleted {count} empty chat(s) nobody came back to within {hours} hours', {
    component: 'worker-agents/chat-retention',
    count: deleted.length,
    hours: ABANDONED_CHAT_HOURS,
  });
}

/** Temporary chats idle past their day, bytes before rows; their keys go with the orphan prune. */
async function deleteTemporaryChats(store: () => Promise<BlobStore | null>): Promise<void> {
  const chatIds = await getDataStore().chats.listTemporaryIdleIds(
    new Date(Date.now() - TEMPORARY_CHAT_HOURS * HOUR_MS),
    RETENTION_BATCH
  );
  if (chatIds.length === 0) return;
  const deletable = await deleteAttachmentBlobs(chatIds, await store());
  if (deletable.length === 0) return;
  await getDataStore().chats.deleteMany(deletable);
  await getDataStore().resourceGrants.deleteForResources('chat', deletable);
  logger.info(
    'deleted {count} temporary chat(s) idle for over {hours} hours, as their owners were told',
    {
      component: 'worker-agents/chat-retention',
      count: deletable.length,
      hours: TEMPORARY_CHAT_HOURS,
    }
  );
}

/**
 * Archive each person's chats that have sat untouched past their own window
 * (capped at the org's retention). Same activity clock as retention —
 * `updated_at` — so the two never disagree about what "idle" means. A chat
 * with a reply running is left alone.
 */
async function archiveIdleChats(
  orgRetentionDays: number,
  store: () => Promise<BlobStore | null>
): Promise<void> {
  const rows = await getDataStore().userPreferences.listByKey(CHAT_ARCHIVE_KEY);
  for (const row of rows) {
    const days = effectiveArchiveDays(parseChatArchivePrefs(row.value), orgRetentionDays);
    if (days === null) continue;
    const archived = await getDataStore().chats.archiveIdle(
      row.subject,
      new Date(Date.now() - days * DAY_MS)
    );
    if (archived.length === 0) continue;
    await expungeCopies(archived, await store());
    logger.info(
      '{count} chat(s) of {actor} idle past their {days}-day archive window were archived',
      {
        component: 'worker-agents/chat-retention',
        ...(await actorAttrs(row.subject)),
        count: archived.length,
        days,
      }
    );
  }
}

/**
 * An archived chat's copies of SharePoint and OneDrive files go: the
 * files live there, and the web app fetches a copy again if the chat is
 * ever looked at. The rows stay, so the files are still listed; the web
 * app does the same for a chat a person archives (lib/chat/store.ts).
 */
async function expungeCopies(chatIds: string[], store: BlobStore | null): Promise<void> {
  if (!store) return;
  for (const copy of await getDataStore().artifacts.listCopiesInChats(chatIds)) {
    await store.deleteObject(copy.blobKey);
  }
}

/** Set once the chats archived before copies were dropped on archiving have had theirs dropped. */
const ARCHIVED_COPIES_DROPPED = 'archived-chat-copies-dropped';

/**
 * Once per deployment: the copies of SharePoint and OneDrive files in
 * chats that were archived before archiving dropped them. A pass that
 * cannot reach the store leaves the mark off, and the next sweep tries.
 */
async function expungeArchivedOnce(store: () => Promise<BlobStore | null>): Promise<void> {
  const settings = getDataStore().platformSettings;
  if (await settings.get(ARCHIVED_COPIES_DROPPED)) return;
  const blobs = await store();
  if (!blobs) return;
  const copies = await getDataStore().artifacts.listCopiesInArchivedChats();
  for (const copy of copies) await blobs.deleteObject(copy.blobKey);
  await settings.insertIfAbsent(ARCHIVED_COPIES_DROPPED, { at: new Date().toISOString() });
  logger.info(
    'the copies of {count} SharePoint and OneDrive file(s) in chats archived earlier were dropped, once',
    { component: 'worker-agents/chat-retention', count: copies.length }
  );
}

/**
 * Chats whose own attachment bytes are gone (or never existed); the rest
 * wait. A file a space holds, a person was shared, or someone else owns
 * outlives its chat: it is detached first, so neither the chat's delete
 * cascade nor this sweep's blob delete reaches it. One still under the
 * chat's own key cannot be detached here (re-sealing needs a person's
 * key), so its chat waits for a delete from the app, which can.
 */
async function deleteAttachmentBlobs(
  chatIds: string[],
  store: BlobStore | null
): Promise<string[]> {
  const blocked = new Set<string>();
  const detach: string[] = [];
  for (const kept of await getDataStore().artifacts.listKeptInChats(chatIds)) {
    if (kept.keyKind === 'artifact') {
      detach.push(kept.id);
    } else {
      blocked.add(kept.chatId);
      logger.warn('chat retention left a chat whose kept file is still under its key', {
        component: 'worker-agents/chat-retention',
        chatId: kept.chatId,
        artifactId: kept.id,
      });
    }
  }
  await getDataStore().artifacts.detachFromChats(detach);
  const attachments = await getDataStore().artifacts.listBlobsInChats(chatIds);
  for (const attachment of attachments) {
    if (!attachment.chatId) continue;
    if (!store) {
      blocked.add(attachment.chatId);
      continue;
    }
    const deleted = await store.deleteObject(attachment.blobKey);
    if (deleted.ok || deleted.err.type === 'NOT_FOUND') {
      await getDataStore().artifacts.delete(attachment.id);
    } else {
      blocked.add(attachment.chatId);
      logger.warn(
        'an attachment of a chat due for deletion could not be removed from blob storage; the chat is kept until it can be: {error}',
        {
          component: 'worker-agents/chat-retention',
          chatId: attachment.chatId,
          attachmentId: attachment.id,
          error: deleted.err.message ?? deleted.err.type,
        }
      );
    }
  }
  return chatIds.filter((id) => !blocked.has(id));
}

async function pruneOrphanGrants(): Promise<void> {
  await getDataStore().resourceGrants.pruneOrphans();
  await delegateClient().pruneOrphanResourceKeys();
}

async function blobStore(): Promise<BlobStore | null> {
  const store = await resolveTenantBlobStore();
  return store.ok ? store.val : null;
}
