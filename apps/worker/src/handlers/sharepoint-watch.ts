/**
 * why: the round does no downloading, no extraction and no embedding. It
 * enqueues one reference per changed document, and the embedding worker
 * fetches the bytes on its own clock (Decision #20). That keeps this handler's
 * runtime bounded by Graph's clock rather than by the size of the library,
 * which matters because the queue reclaims a claim after ten minutes.
 *
 * vendor: a SharePoint document library and a personal OneDrive are the same
 * thing to Graph. Drive delta differs from mail delta in four ways, each a
 * silent bug if assumed otherwise. Deletions arrive as a `deleted` facet;
 * mail's `@removed` never appears, so a copied mail check misses every
 * deletion. The response is recursive over the whole drive and includes the
 * root, folders and packages, none of which are documents. A folder rename
 * returns the folder and all its descendants, so stored paths self-heal for
 * free. The token can expire: Graph answers 410 `resyncRequired`, and the only
 * correct response is to drop the cursor and re-enumerate.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { actorFields, actorForAccount } from '../log-actor';
import {
  initialDeltaUrl,
  runDeltaRound,
  sharepointRefId,
  SHAREPOINT_KNOWLEDGE_PROVIDER,
} from '@renkei/connector-microsoft';
import { readObjectMetadataBatch } from '@renkei/knowledge';
import { isExtractableCandidate, DEFAULT_MAX_INPUT_BYTES } from '@renkei/document-text';
import { enqueueKnowledgeEvent } from '../enqueue';
import { logger } from '../logger';
import { TitleList } from '../log-titles';
import type { MicrosoftAccess } from './microsoft-access';
import { isRecord } from '@renkei/guards';

const COMPONENT = 'sharepoint/watch';

/**
 * why: smaller than mail's 50 so one big library cannot monopolise a sweep
 * pass. The unfollowed nextLink is persisted as the cursor, so the next round
 * continues where this one stopped.
 */
const DRIVE_MAX_PAGES = 10;

export interface DriveWatchRow {
  id: string;
  account_id: string;
  scope_key: string;
  scope_label: string | null;
  cursor: string | null;
}

export interface DriveSyncResult {
  /** invariant: documents enqueued for ingestion, not yet indexed; a queue hop follows. */
  items: number;
  /**
   * invariant: unchanged by cTag. The number that distinguishes "quiet" from
   * "re-embedding itself".
   */
  skipped: number;
  removed: number;
  unsupported: number;
  oversized: number;
  /** invariant: the names of the enqueued documents, bounded (log-titles.ts). */
  titles: string[];
  cursor: string | null;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** vendor: Graph reports a deletion as a facet on an otherwise sparse entry. */
function isDeleted(entry: Record<string, unknown>): boolean {
  return entry.deleted !== undefined;
}

/** vendor: folders, the drive root and packages (OneNote) are containers, not documents. */
function isContainer(entry: Record<string, unknown>): boolean {
  return entry.folder !== undefined || entry.root !== undefined || entry.package !== undefined;
}

export async function runDriveWatchSync(
  access: MicrosoftAccess,
  row: DriveWatchRow
): Promise<DriveSyncResult> {
  const watches = getDataStore().contentWatches;

  const driveId = row.scope_key;
  const fullEnumeration = row.cursor === null;
  // why: a per-round stamp. Once an enumeration that started cursorless
  // closes, anything still carrying an older epoch is gone from the source.
  const syncEpoch = randomUUID();
  const startUrl = row.cursor ?? initialDeltaUrl('drive', { driveId });

  const round = await runDeltaRound(access.auth, startUrl, { maxPages: DRIVE_MAX_PAGES });
  if (!round.ok) {
    // vendor: a delta token that has aged out is not an error; it is an
    // instruction to start over.
    //
    // why: cheap, because the cTag skip means re-enumerating costs enumeration
    // only: no re-download, no re-embed.
    if (round.err.cause === 410) {
      await watches.restartCursor(row.id);
      logger.info(
        'the delta token of {actor}\'s watch on the library "{scope}" expired; it is re-enumerated from scratch (unchanged files are not re-embedded)',
        {
          component: COMPONENT,
          ...actorFields(await actorForAccount(row.account_id)),
          accountId: row.account_id,
          scope: row.scope_label ?? driveId,
          driveId,
        }
      );
      return {
        items: 0,
        skipped: 0,
        removed: 0,
        unsupported: 0,
        oversized: 0,
        titles: [],
        cursor: null,
      };
    }
    throw new Error(`delta round failed for drive ${driveId}: ${round.err.message ?? 'unknown'}`);
  }

  const entries = round.val.items.filter(isRecord);

  // why: one metadata read for the whole round rather than one per item.
  // Without this, every resync and every cursor loss re-downloads a whole
  // library.
  const candidateRefIds = entries
    .filter((entry) => !isDeleted(entry) && !isContainer(entry) && str(entry.id))
    .map((entry) => sharepointRefId(driveId, str(entry.id)));
  const stored = await readObjectMetadataBatch(SHAREPOINT_KNOWLEDGE_PROVIDER, candidateRefIds);
  const known = stored.ok ? stored.val : new Map<string, Record<string, unknown>>();

  const orderingKey = `sharepoint/${driveId}`;
  // why: which documents, not just how many. The counts alone cannot answer
  // "did the file I just saved get picked up?".
  const indexed = new TitleList();
  const result: DriveSyncResult = {
    items: 0,
    skipped: 0,
    removed: 0,
    unsupported: 0,
    oversized: 0,
    titles: [],
    cursor: round.val.deltaLink ?? round.val.nextLink,
  };

  for (const entry of entries) {
    const objectId = str(entry.id);
    if (!objectId) continue;
    const refId = sharepointRefId(driveId, objectId);

    if (isDeleted(entry)) {
      await enqueueKnowledgeEvent(
        'delete.object',
        { provider: SHAREPOINT_KNOWLEDGE_PROVIDER, refId },
        orderingKey
      );
      result.removed += 1;
      continue;
    }
    if (isContainer(entry)) continue;

    const file = isRecord(entry.file) ? entry.file : null;
    // vendor: no file facet and no folder facet is something Graph models that
    // we do not index (a bundle, a shortcut). Skipping is correct and silent.
    if (!file) continue;

    const name = str(entry.name);
    const mimeType = str(file.mimeType);
    const size = typeof entry.size === 'number' ? entry.size : undefined;

    if (size !== undefined && size > DEFAULT_MAX_INPUT_BYTES) {
      result.oversized += 1;
      continue;
    }
    // why: decided from name and type alone, before any download. A 400MB
    // video must never be fetched just to discover it is a video.
    if (!isExtractableCandidate({ fileName: name, contentType: mimeType, sizeBytes: size })) {
      result.unsupported += 1;
      continue;
    }

    // vendor: cTag, not eTag. eTag also bumps on a rename or a metadata edit,
    // so skipping on it would re-download and re-embed unchanged content.
    const cTag = str(entry.cTag);
    const previous = known.get(refId);
    if (cTag && previous && previous.cTag === cTag) {
      result.skipped += 1;
      continue;
    }

    const parent = isRecord(entry.parentReference) ? entry.parentReference : {};
    await enqueueKnowledgeEvent(
      'ingest.document',
      {
        provider: SHAREPOINT_KNOWLEDGE_PROVIDER,
        refId,
        // invariant: whose grant the embedding worker downloads with.
        accountId: access.accountId,
        driveId,
        itemId: objectId,
        name,
        mimeType,
        size: size ?? null,
        cTag,
        webUrl: str(entry.webUrl) || null,
        // why: who last touched it is a document's most useful attribution,
        // and free here since Graph already returned it.
        lastModifiedBy:
          isRecord(entry.lastModifiedBy) && isRecord(entry.lastModifiedBy.user)
            ? str(entry.lastModifiedBy.user.displayName) || null
            : null,
        path: `${str(parent.path)}/${name}`.replace(/^\/?root:/, ''),
        scopeKey: driveId,
        scopeLabel: row.scope_label,
        sourceAt: str(entry.lastModifiedDateTime) || null,
        syncEpoch,
      },
      orderingKey
    );
    indexed.add(name);
    result.items += 1;
  }
  result.titles = indexed.titles();

  // invariant: when a cursorless enumeration closes (Graph handed back a real
  // deltaLink rather than a capped continuation), everything that survived it
  // has been re-stamped, so anything older is gone. Lane FIFO on the shared
  // ordering key guarantees this runs after every ingest above.
  if (fullEnumeration && round.val.deltaLink !== null) {
    await enqueueKnowledgeEvent(
      'reconcile.drive',
      { provider: SHAREPOINT_KNOWLEDGE_PROVIDER, driveId, syncEpoch },
      orderingKey
    );
  }

  // invariant: cursor and counters are written last and together. A crash
  // before this point replays the round into idempotent enqueues, which is the
  // safe direction.
  await watches.recordRound(row.id, {
    cursor: result.cursor,
    items: result.items,
    // vendor: a capped round is mid-enumeration; only a real deltaLink means
    // caught up.
    syncStatus: round.val.deltaLink === null ? 'syncing' : 'idle',
  });

  const actor = await actorForAccount(row.account_id);
  const fields = {
    component: COMPONENT,
    scope: row.scope_label ?? driveId,
    // why: the opaque drive id stays searchable in the metadata.
    driveId,
    ...actorFields(actor),
    accountId: row.account_id,
    items: result.items,
    skipped: result.skipped,
    unsupported: result.unsupported,
    oversized: result.oversized,
    removed: result.removed,
    // why: the names themselves, so a search on a filename finds the round
    // that took it in. `documents` is the phrase the sentence uses.
    titles: result.titles,
    documents: indexed.summary(),
  };
  if (result.items > 0 || result.removed > 0) {
    logger.info(
      '{actor}\'s watch on the library "{scope}" took in {items} document(s): {documents} — {skipped} unchanged, {unsupported} unsupported, {oversized} oversized, {removed} removed',
      fields
    );
  } else {
    // why: a poll that found nothing is true, frequent, and not worth a line
    // someone has to read past.
    logger.debug('{actor}\'s watch on the library "{scope}" found nothing new', fields);
  }

  return result;
}
