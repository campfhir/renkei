/**
 * Network shares in the knowledge index: one entry for each file the
 * people connected to a share can list (provider `fileshare`, ref the
 * share's id and the file's path), kept in step with the share by this
 * sweep.
 *
 * An entry is the file's NAME and the FOLDER it is in, never its
 * contents: nothing is read off the share but its listings.
 *
 * A share has no account of its own. Each person connects with theirs,
 * and the file server decides what that account sees. So the sweep walks
 * a share once on each connected person's account (through the delegate,
 * as every share operation goes) and indexes the union. That union is
 * wider than any one of them may see, which is why an entry is never
 * shown on the index's word: the web app's verifier asks the share, on
 * the account of the person searching, whether they can see that file
 * (apps/web/lib/file-shares/share-knowledge.ts).
 *
 * A walk is bounded (folders, files, people), and a share too large for
 * the bounds is indexed as far as they reach. Entries are deleted only
 * after a walk that finished whole: a share that did not answer, or was
 * cut short, keeps what it had.
 */

import { getDataStore } from '@renkei/db';
import {
  fsListFolder,
  type ClientResult,
  type WireEntry,
  type WireListing,
} from '@renkei/fileshares-client';
import {
  SHARE_KNOWLEDGE_PROVIDER,
  deleteObjectChunks,
  ingestObjectChunks,
  resolveEmbeddingProvider,
  shareFileRef,
} from '@renkei/knowledge';
import { logger } from '../logger';

const COMPONENT = 'files/share-index-sweep';

/** A new or renamed file on a share is searchable within about this long. */
export const SHARE_INDEX_SWEEP_INTERVAL_MS = 6 * 60 * 60_000;

export interface WalkLimits {
  /** Folders listed in one person's walk of one share. */
  folders: number;
  /** Files taken from one share, over everyone's walks. */
  files: number;
}

export const WALK_LIMITS: WalkLimits = { folders: 2_000, files: 20_000 };

/** People whose accounts a share is walked on in one pass. */
const MAX_WALKERS = 10;

/** Files written per share per pass: one embedding call each. The rest wait for the next. */
const MAX_WRITES = 500;

type ListFolder = (path: string) => Promise<ClientResult<WireListing>>;

export interface ShareWalk {
  /** The files found, by path. */
  files: Map<string, WireEntry>;
  /** False when the walk was cut short or a folder failed for a reason other than access. */
  whole: boolean;
}

/** A folder this account may not open, or that went between two listings: skipped, not a fault. */
function closedToThem(result: ClientResult<WireListing>): boolean {
  return !result.ok && result.err.kind === 'op' && [403, 404].includes(result.err.status);
}

/**
 * One account's walk of a share, breadth first from the root, into
 * `files`. A folder the account cannot open is passed over; the root
 * failing, any other failure, or a bound reached leaves the walk not
 * whole.
 */
export async function walkShare(
  list: ListFolder,
  limits: WalkLimits,
  files: Map<string, WireEntry> = new Map()
): Promise<ShareWalk> {
  const queue = ['/'];
  const listed = new Set<string>(queue);
  let whole = true;
  let folders = 0;
  while (queue.length > 0) {
    if (folders >= limits.folders) return { files, whole: false };
    const path = queue.shift() ?? '/';
    folders += 1;
    const result = await list(path);
    if (!result.ok) {
      if (path === '/' || !closedToThem(result)) whole = false;
      if (path === '/') return { files, whole };
      continue;
    }
    for (const entry of result.val.entries) {
      if (entry.kind === 'dir') {
        if (!listed.has(entry.path)) {
          listed.add(entry.path);
          queue.push(entry.path);
        }
      } else if (!files.has(entry.path)) {
        if (files.size >= limits.files) return { files, whole: false };
        files.set(entry.path, entry);
      }
    }
  }
  return { files, whole };
}

/** The folder a file is in, as a person reads it. */
function folderOf(path: string): string {
  const at = path.lastIndexOf('/');
  return at <= 0 ? '/' : path.slice(0, at);
}

/**
 * What an entry was made from. A file changed on another day is written
 * again for its date; one changed twice in a day is not.
 */
export function shareFileStamp(entry: Pick<WireEntry, 'modifiedAt'>): string {
  return (entry.modifiedAt ?? '').slice(0, 10) || 'undated';
}

/** What is embedded and searched: the name as a heading over where it is. */
export function shareFileContent(
  shareName: string,
  entry: Pick<WireEntry, 'name' | 'path'>
): string {
  return `# ${entry.name}\n\n${shareName} ${folderOf(entry.path)}`;
}

export function shareFileMetadata(
  share: { id: string; name: string },
  entry: WireEntry
): Record<string, unknown> {
  return {
    kind: 'file',
    title: entry.name,
    fileName: entry.name,
    shareId: share.id,
    shareName: share.name,
    path: entry.path,
    folder: folderOf(entry.path),
    // A search proposes a person the shares they connected, by this.
    scopeKey: share.id,
    url: `/api/fileshares/${share.id}/file?path=${encodeURIComponent(entry.path)}`,
    stamp: shareFileStamp(entry),
  };
}

interface ShareOutcome {
  indexed: number;
  removed: number;
  /** False when the embedder or the store failed and the pass should stop. */
  healthy: boolean;
}

async function sweepShare(
  share: { id: string; name: string },
  embedder: NonNullable<Awaited<ReturnType<typeof resolveEmbeddingProvider>>>
): Promise<ShareOutcome> {
  const store = getDataStore();
  const subjects = await store.fileShares.connectedSubjects(share.id, MAX_WALKERS);

  // Nobody connected: nobody could be shown an entry, so there are none.
  const files = new Map<string, WireEntry>();
  let whole = true;
  for (const subject of subjects) {
    const walk = await walkShare(
      (path) => fsListFolder({ shareId: share.id, subject }, path),
      WALK_LIMITS,
      files
    );
    whole &&= walk.whole;
  }

  const held = new Map(
    (await store.knowledgeChunks.scopeStamps(SHARE_KNOWLEDGE_PROVIDER, share.id, 'stamp')).map(
      (row) => [row.refId, row.stamp]
    )
  );

  let removed = 0;
  if (whole) {
    const found = new Set([...files.keys()].map((path) => shareFileRef(share.id, path)));
    for (const refId of held.keys()) {
      if (found.has(refId)) continue;
      const deleted = await deleteObjectChunks(SHARE_KNOWLEDGE_PROVIDER, refId);
      if (deleted.ok) removed += 1;
    }
  }

  let indexed = 0;
  for (const entry of files.values()) {
    if (indexed >= MAX_WRITES) break;
    const refId = shareFileRef(share.id, entry.path);
    if (held.get(refId) === shareFileStamp(entry)) continue;
    const ingested = await ingestObjectChunks(
      embedder,
      {
        provider: SHARE_KNOWLEDGE_PROVIDER,
        refId,
        content: shareFileContent(share.name, entry),
        metadata: shareFileMetadata(share, entry),
        sourceAt: entry.modifiedAt,
      },
      // A name and a folder: one chunk, and no model is asked about it.
      { maxChars: 4_000, overlap: 0, keywords: null }
    );
    if (!ingested.ok) {
      logger.warn(
        'the share index stopped at share "{share}" after {indexed} file(s): {error}; the rest are tried again on the next pass',
        {
          component: COMPONENT,
          share: share.name,
          shareId: share.id,
          indexed,
          error: ingested.err.message ?? ingested.err.type,
        }
      );
      return { indexed, removed, healthy: false };
    }
    indexed += 1;
  }

  if (indexed > 0 || removed > 0 || !whole) {
    logger.info(
      'the share index took in {indexed} file(s) of share "{share}" by name and folder and dropped {removed} that are gone, from the listings of {walkers} connected account(s); the walk was {extent}',
      {
        component: COMPONENT,
        share: share.name,
        shareId: share.id,
        indexed,
        removed,
        walkers: subjects.length,
        extent: whole ? 'whole' : 'cut short, so nothing was dropped',
      }
    );
  }
  return { indexed, removed, healthy: true };
}

export async function sweepShareIndex(): Promise<void> {
  // No embedding provider: nothing can be indexed, and that is the
  // organization's setting, not a fault to report.
  const embedder = await resolveEmbeddingProvider();
  if (!embedder) return;

  for (const share of await getDataStore().fileShares.list()) {
    // A share switched off is proposed to nobody; its entries wait for it.
    if (!share.enabled) continue;
    const outcome = await sweepShare(share, embedder);
    if (!outcome.healthy) return;
  }
}
