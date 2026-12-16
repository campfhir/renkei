/**
 * security: each operation resolves the caller's own stored credential
 * fresh. There is no Renkei-side authorization in this model: the file
 * server judges every operation by the account the person connected with,
 * exactly as a provider judges an OAuth token. What the server refuses
 * surfaces as 'access_denied'; Renkei adds no verdicts of its own beyond
 * path hygiene.
 *
 * why: its own seam because the file-share I/O runs in a dedicated worker
 * process (apps/worker-fileshares). SMB/SFTP sessions are heavy, slow I/O
 * against servers with no rate limits of their own, and isolating them keeps
 * a wedged NAS from tying up web request handlers. The web app never opens a
 * backend connection: it calls the worker over authenticated HTTP, and the
 * worker calls these functions.
 *
 * why: errors are one tag union across resolution and backend failures so
 * the HTTP layer maps them mechanically. Refusal messages are user-facing
 * and phrased here, once, so the MCP tools and REST routes answer
 * identically.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { EntryKind, ShareEntry, ShareSummary } from './types';
import { childPath, normalizePath, parentPath, type PathError } from './paths';
import type { ShareCredentials } from './credentials';
import { openCredentialsForSubject } from './user-credentials';
import { openBackend, type BackendError, type ShareBackend } from './backend';
import { withSessionLimits } from './limits';
import { getShare, readConnectionCiphertext, recordHostKeyFingerprint } from './store';

export type ServiceError =
  | BackendError
  /** invariant: share missing or disabled. */
  | 'no_share'
  | 'not_connected'
  /** invariant: a stored credential exists but cannot be decrypted or parsed. */
  | 'bad_credentials'
  /** invariant: the store could not be read; always fail closed. */
  | 'store'
  /** invariant: the supplied path or name is unusable; the message says how. */
  | 'bad_path';

/**
 * why: nothing today. The store is reached through `getDataStore()` and
 * credentials through the caller's key; kept as a parameter so a dependency
 * can return without touching every operation's signature.
 */
export type ServiceDeps = Record<never, never>;

/** why: responses echo these fields so callers can name the share without a DB read. */
export interface ShareRef {
  id: string;
  name: string;
}

export interface ResolvedConnection {
  share: ShareSummary;
  credentials: ShareCredentials;
}

export interface SubjectTarget {
  shareId: string;
  subject: string;
  /**
   * invariant: set, it is the person's credential as the delegate opened
   * and attached it, the one process that holds a key
   * (docs/delegate-key-design.md). Null means the caller named none: the
   * worker has nothing to open a stored one with and answers
   * `not_connected`. Undefined keeps the stored lookup, for the package's
   * own in-process callers and tests.
   */
  credentials?: ShareCredentials | null;
}

const TRAVERSAL_MESSAGE =
  'That path climbs out of the share (".." is not allowed here). Give the path from the share root, like /reports/q4.';

function badPath(kind: PathError): Result<never, ServiceError> {
  return err('bad_path' as const, {
    message: kind === 'PATH_TRAVERSAL' ? TRAVERSAL_MESSAGE : 'That is not a usable path.',
  });
}

/**
 * why: every op starts here and nothing is cached across calls, so a
 * disconnect on the connectors page takes effect on the next operation, not
 * the next connection.
 */
export async function resolveConnection(
  deps: ServiceDeps,
  target: SubjectTarget
): Promise<Result<ResolvedConnection, ServiceError>> {
  const share = await getShare(target.shareId);
  if (!share.ok) return err('store' as const, { message: 'Could not read the share.' });
  if (!share.val || !share.val.summary.enabled) return err('no_share' as const);
  if (target.credentials) {
    return ok({
      share: share.val.summary,
      credentials: target.credentials,
    });
  }
  if (target.credentials === null) return err('not_connected' as const);

  const ciphertext = await readConnectionCiphertext(target.shareId, target.subject);
  if (!ciphertext.ok) return err('store' as const, { message: 'Could not read the share.' });
  if (ciphertext.val === null) return err('not_connected' as const);
  const credentials = await openCredentialsForSubject(target.subject, ciphertext.val);
  if (!credentials.ok) return err('bad_credentials' as const);
  return ok({ share: share.val.summary, credentials: credentials.val });
}

/**
 * security: trust on first use for an SFTP share with no pinned host key.
 * The key the first successful handshake verified is recorded on the share
 * (only while none is pinned, store.recordHostKeyFingerprint), so every
 * later connection, by anyone, is held to it and the admin sees it on the
 * share's page to confirm.
 *
 * why: a store failure here is not fatal to the operation. The connection
 * itself already succeeded against the key the admin will be shown.
 */
function hostKeyRecorder(
  _deps: ServiceDeps,
  share: ShareSummary,
  onRecorded?: (fingerprint: string, recorded: boolean) => void
): ((fingerprint: string) => Promise<void>) | undefined {
  if (share.protocol !== 'sftp' || share.hostKeyFingerprint !== null) return undefined;
  return async (fingerprint) => {
    const recorded = await recordHostKeyFingerprint(share.id, fingerprint);
    onRecorded?.(fingerprint, recorded.ok && recorded.val);
  };
}

/** invariant: the backend is always closed, whatever `work` does. */
async function withShareSession<T>(
  deps: ServiceDeps,
  connection: ResolvedConnection,
  work: (backend: ShareBackend) => Promise<Result<T, BackendError>>
): Promise<Result<T, BackendError>> {
  return withSessionLimits(connection.share.id, 'interactive', async () => {
    const opened = await openBackend(connection.share, connection.credentials, {
      onHostKey: hostKeyRecorder(deps, connection.share),
    });
    if (!opened.ok) return opened;
    try {
      return await work(opened.val);
    } finally {
      await opened.val.close();
    }
  });
}

function shareRef(share: ShareSummary): ShareRef {
  return { id: share.id, name: share.name };
}

export interface FolderListing {
  share: ShareRef;
  path: string;
  entries: ShareEntry[];
}

export async function serviceListFolder(
  deps: ServiceDeps,
  target: SubjectTarget,
  rawPath: string
): Promise<Result<FolderListing, ServiceError>> {
  const connection = await resolveConnection(deps, target);
  if (!connection.ok) return connection;
  const path = normalizePath(rawPath);
  if (!path.ok) return badPath(path.err.type);

  const listed = await withShareSession(deps, connection.val, (backend) => backend.list(path.val));
  if (!listed.ok) return listed;
  return ok({
    share: shareRef(connection.val.share),
    path: path.val,
    entries: listed.val.map((entry) => ({ ...entry, path: childPath(path.val, entry.name) })),
  });
}

export interface EntryDetails {
  share: ShareRef;
  path: string;
  kind: EntryKind;
  size: number | null;
  modifiedAt: Date | null;
  /** invariant: null where the protocol has nothing to say (see RawEntry). */
  createdAt: Date | null;
  owner: string | null;
  group: string | null;
}

export async function serviceStatEntry(
  deps: ServiceDeps,
  target: SubjectTarget,
  rawPath: string
): Promise<Result<EntryDetails, ServiceError>> {
  const connection = await resolveConnection(deps, target);
  if (!connection.ok) return connection;
  const path = normalizePath(rawPath);
  if (!path.ok) return badPath(path.err.type);

  const stats = await withShareSession(deps, connection.val, (backend) => backend.stat(path.val));
  if (!stats.ok) return stats;
  return ok({
    share: shareRef(connection.val.share),
    path: path.val,
    kind: stats.val.kind,
    size: stats.val.size,
    modifiedAt: stats.val.modifiedAt,
    createdAt: stats.val.createdAt ?? null,
    owner: stats.val.owner ?? null,
    group: stats.val.group ?? null,
  });
}

export interface FileContent {
  share: ShareRef;
  path: string;
  bytes: Uint8Array;
}

export async function serviceReadFile(
  deps: ServiceDeps,
  target: SubjectTarget,
  rawPath: string,
  maxBytes: number
): Promise<Result<FileContent, ServiceError>> {
  const connection = await resolveConnection(deps, target);
  if (!connection.ok) return connection;
  const path = normalizePath(rawPath);
  if (!path.ok) return badPath(path.err.type);
  if (path.val === '/') return err('bad_path' as const, { message: 'That is not a file.' });

  const content = await withShareSession(deps, connection.val, (backend) =>
    backend.read(path.val, maxBytes)
  );
  if (!content.ok) return content;
  return ok({ share: shareRef(connection.val.share), path: path.val, bytes: content.val });
}

export async function serviceWriteFile(
  deps: ServiceDeps,
  target: SubjectTarget,
  rawPath: string,
  bytes: Uint8Array,
  maxBytes: number
): Promise<Result<{ share: ShareRef; path: string }, ServiceError>> {
  const connection = await resolveConnection(deps, target);
  if (!connection.ok) return connection;
  const path = normalizePath(rawPath);
  if (!path.ok) return badPath(path.err.type);
  if (path.val === '/') return err('bad_path' as const, { message: 'That is not a file.' });
  if (bytes.byteLength > maxBytes) {
    return err('too_large' as const, {
      message: `The file exceeds the ${maxBytes}-byte limit.`,
    });
  }

  const written = await withShareSession(deps, connection.val, (backend) =>
    backend.write(path.val, bytes)
  );
  if (!written.ok) return written;
  return ok({ share: shareRef(connection.val.share), path: path.val });
}

/** why: a file written in pieces is gathered beside where it will go until it is whole. */
export function partialPathFor(path: string): string {
  const cut = path.lastIndexOf('/');
  return `${path.slice(0, cut + 1)}.${path.slice(cut + 1)}.renkei-partial`;
}

/** invariant: one block is handed to the share at a time; it is what a write holds in memory. */
export const WRITE_BLOCK_BYTES = 4 * 1_048_576;

export interface WritePartResult {
  share: ShareRef;
  path: string;
  /** invariant: how much of the file the share holds now. */
  offset: number;
  /** invariant: the file is whole and at `path`. */
  done: boolean;
  /** invariant: the piece did not start where the share's copy ends and was not written. */
  moved: boolean;
}

async function* inBlocks(source: AsyncIterable<Uint8Array>, size: number): AsyncGenerator<Buffer> {
  let held: Buffer[] = [];
  let bytes = 0;
  for await (const part of source) {
    let rest = Buffer.from(part.buffer, part.byteOffset, part.byteLength);
    while (bytes + rest.byteLength >= size) {
      const take = size - bytes;
      yield Buffer.concat([...held, rest.subarray(0, take)], size);
      rest = rest.subarray(take);
      held = [];
      bytes = 0;
    }
    if (rest.byteLength > 0) {
      // why: copied, because the source may reuse the memory once it is asked for more.
      held.push(Buffer.from(rest));
      bytes += rest.byteLength;
    }
  }
  if (bytes > 0) yield Buffer.concat(held, bytes);
}

/**
 * invariant: `source` is never held, only a block of it at a time. What the
 * share holds is the truth: a piece that starts anywhere but its end is not
 * written and comes back `moved` with where to carry on. A piece at 0 starts
 * the file over. The piece that reaches `total` moves the partial file into
 * place, over a file already there.
 */
export async function serviceWritePart(
  deps: ServiceDeps,
  target: SubjectTarget,
  rawPath: string,
  piece: { offset: number; total: number; source: AsyncIterable<Uint8Array> },
  maxBytes: number
): Promise<Result<WritePartResult, ServiceError>> {
  const connection = await resolveConnection(deps, target);
  if (!connection.ok) return connection;
  const path = normalizePath(rawPath);
  if (!path.ok) return badPath(path.err.type);
  if (path.val === '/') return err('bad_path' as const, { message: 'That is not a file.' });
  const { offset, total } = piece;
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(total) || offset < 0) {
    return err('bad_path' as const, { message: 'offset and total say where the piece goes.' });
  }
  if (total > maxBytes || offset > total) {
    return err('too_large' as const, { message: `The file exceeds the ${maxBytes}-byte limit.` });
  }
  const partial = partialPathFor(path.val);
  const share = shareRef(connection.val.share);

  return withShareSession<WritePartResult>(deps, connection.val, async (backend) => {
    if (offset > 0) {
      const there = await backend.stat(partial);
      if (!there.ok && there.err.type !== 'not_found') return there;
      const have = there.ok ? (there.val.size ?? 0) : 0;
      if (have !== offset) {
        return ok({ share, path: path.val, offset: have, done: false, moved: true });
      }
    }
    let at = offset;
    for await (const block of inBlocks(piece.source, WRITE_BLOCK_BYTES)) {
      if (at + block.byteLength > total) {
        return err('too_large' as const, { message: 'The piece runs past the size of the file.' });
      }
      const written = await backend.writeAt(partial, at, block);
      if (!written.ok) return written;
      at += block.byteLength;
    }
    if (total === 0) {
      const made = await backend.writeAt(partial, 0, new Uint8Array(0));
      if (!made.ok) return made;
    }
    if (at < total) return ok({ share, path: path.val, offset: at, done: false, moved: false });

    // why: the whole file goes into place over what is there, and rename itself never replaces.
    const existing = await backend.stat(path.val);
    if (existing.ok) {
      if (existing.val.kind === 'dir') {
        return err('exists' as const, { message: 'A folder is at that path.' });
      }
      const removed = await backend.remove(path.val, 'file');
      if (!removed.ok) return removed;
    } else if (existing.err.type !== 'not_found') {
      return existing;
    }
    const placed = await backend.rename(partial, path.val);
    if (!placed.ok) return placed;
    return ok({ share, path: path.val, offset: total, done: true, moved: false });
  });
}

export async function serviceDiscardPart(
  deps: ServiceDeps,
  target: SubjectTarget,
  rawPath: string
): Promise<Result<{ share: ShareRef; path: string }, ServiceError>> {
  const connection = await resolveConnection(deps, target);
  if (!connection.ok) return connection;
  const path = normalizePath(rawPath);
  if (!path.ok) return badPath(path.err.type);
  if (path.val === '/') return err('bad_path' as const, { message: 'That is not a file.' });
  const dropped = await withShareSession(deps, connection.val, async (backend) => {
    const removed = await backend.remove(partialPathFor(path.val), 'file');
    return !removed.ok && removed.err.type !== 'not_found' ? removed : ok(undefined);
  });
  if (!dropped.ok) return dropped;
  return ok({ share: shareRef(connection.val.share), path: path.val });
}

export async function serviceMakeFolder(
  deps: ServiceDeps,
  target: SubjectTarget,
  rawPath: string
): Promise<Result<{ share: ShareRef; path: string }, ServiceError>> {
  const connection = await resolveConnection(deps, target);
  if (!connection.ok) return connection;
  const path = normalizePath(rawPath);
  if (!path.ok) return badPath(path.err.type);
  if (path.val === '/') {
    return err('bad_path' as const, { message: 'The share root already exists.' });
  }

  const made = await withShareSession(deps, connection.val, (backend) => backend.mkdir(path.val));
  if (!made.ok) return made;
  return ok({ share: shareRef(connection.val.share), path: path.val });
}

/**
 * invariant: non-recursive. A non-empty folder is the backend's 'not_empty',
 * never a tree delete.
 */
export async function serviceRemoveEntry(
  deps: ServiceDeps,
  target: SubjectTarget,
  rawPath: string
): Promise<Result<{ share: ShareRef; path: string }, ServiceError>> {
  const connection = await resolveConnection(deps, target);
  if (!connection.ok) return connection;
  const path = normalizePath(rawPath);
  if (!path.ok) return badPath(path.err.type);
  if (path.val === '/') {
    return err('bad_path' as const, { message: 'The share root cannot be deleted.' });
  }

  const removed = await withShareSession(deps, connection.val, async (backend) => {
    const stats = await backend.stat(path.val);
    if (!stats.ok) return stats;
    return backend.remove(path.val, stats.val.kind);
  });
  if (!removed.ok) return removed;
  return ok({ share: shareRef(connection.val.share), path: path.val });
}

export interface RemovePreview {
  share: ShareRef;
  path: string;
  kind: EntryKind;
  size: number | null;
  modifiedAt: Date | null;
}

/**
 * invariant: no destructive backend call is made.
 *
 * why: a non-empty folder is refused here because the card must never
 * promise a deletion the confirm path would refuse.
 */
export async function servicePreviewRemove(
  deps: ServiceDeps,
  target: SubjectTarget,
  rawPath: string
): Promise<Result<RemovePreview, ServiceError>> {
  const connection = await resolveConnection(deps, target);
  if (!connection.ok) return connection;
  const path = normalizePath(rawPath);
  if (!path.ok) return badPath(path.err.type);
  if (path.val === '/') {
    return err('bad_path' as const, { message: 'The share root cannot be deleted.' });
  }

  const looked = await withShareSession(deps, connection.val, async (backend) => {
    const stats = await backend.stat(path.val);
    if (!stats.ok) return stats;
    if (stats.val.kind === 'dir') {
      const children = await backend.list(path.val);
      if (!children.ok) return children;
      if (children.val.length > 0) return err('not_empty' as const);
    }
    return ok(stats.val);
  });
  if (!looked.ok) return looked;
  return ok({
    share: shareRef(connection.val.share),
    path: path.val,
    kind: looked.val.kind,
    size: looked.val.size,
    modifiedAt: looked.val.modifiedAt,
  });
}

export interface RelocationOutcome {
  share: ShareRef;
  /** invariant: the entry's path after the operation. */
  path: string;
  /** invariant: true when source and destination were already the same path; no I/O ran. */
  unchanged: boolean;
}

async function relocate(
  deps: ServiceDeps,
  connection: ResolvedConnection,
  source: string,
  destination: string
): Promise<Result<RelocationOutcome, ServiceError>> {
  if (destination === source) {
    return ok({ share: shareRef(connection.share), path: destination, unchanged: true });
  }
  const renamed = await withShareSession(deps, connection, (backend) =>
    backend.rename(source, destination)
  );
  if (!renamed.ok) return renamed;
  return ok({ share: shareRef(connection.share), path: destination, unchanged: false });
}

export async function serviceMoveEntry(
  deps: ServiceDeps,
  target: SubjectTarget,
  rawPath: string,
  rawToFolder: string
): Promise<Result<RelocationOutcome, ServiceError>> {
  const connection = await resolveConnection(deps, target);
  if (!connection.ok) return connection;
  const source = normalizePath(rawPath);
  if (!source.ok) return badPath(source.err.type);
  if (source.val === '/') {
    return err('bad_path' as const, { message: 'The share root cannot be moved.' });
  }
  const toFolder = normalizePath(rawToFolder);
  if (!toFolder.ok) return badPath(toFolder.err.type);

  const name = source.val.slice(source.val.lastIndexOf('/') + 1);
  const destination = childPath(toFolder.val, name);
  return relocate(deps, connection.val, source.val, destination);
}

/** invariant: the new name must be a plain single name. */
export async function serviceRenameEntry(
  deps: ServiceDeps,
  target: SubjectTarget,
  rawPath: string,
  rawNewName: string
): Promise<Result<RelocationOutcome, ServiceError>> {
  const connection = await resolveConnection(deps, target);
  if (!connection.ok) return connection;
  const source = normalizePath(rawPath);
  if (!source.ok) return badPath(source.err.type);
  if (source.val === '/') {
    return err('bad_path' as const, { message: 'The share root cannot be renamed.' });
  }
  const newName = rawNewName.trim();
  if (!newName || newName.includes('/') || newName.includes('\\') || newName === '..') {
    return err('bad_path' as const, {
      message: 'The new name must be a plain name with no path separators.',
    });
  }

  const destination = childPath(parentPath(source.val), newName);
  return relocate(deps, connection.val, source.val, destination);
}

/**
 * security: the credential arrives explicit (unsaved) over the authenticated
 * worker seam and is re-validated at that boundary.
 *
 * invariant: success means the account opened a session and listed the share
 * root.
 */
export interface TestConnectionOutcome {
  entries: number;
  /**
   * invariant: SFTP only, absent for SMB. The host key the handshake
   * verified: pinned already, or recorded by this very connection
   * (`recorded`, trust-on-first-use) for the admin to confirm on the
   * share's page.
   */
  hostKey?: { fingerprint: string; recorded: boolean };
}

export async function serviceTestConnection(
  deps: ServiceDeps,
  shareId: string,
  credentials: ShareCredentials
): Promise<Result<TestConnectionOutcome, ServiceError>> {
  const share = await getShare(shareId);
  if (!share.ok) return err('store' as const, { message: 'Could not read the share.' });
  if (!share.val || !share.val.summary.enabled) return err('no_share' as const);
  const summary = share.val.summary;
  if (credentials.protocol !== summary.protocol) {
    return err('bad_credentials' as const);
  }

  let hostKey: TestConnectionOutcome['hostKey'];
  if (summary.protocol === 'sftp' && summary.hostKeyFingerprint !== null) {
    hostKey = { fingerprint: summary.hostKeyFingerprint, recorded: false };
  }
  const listed = await withSessionLimits(shareId, 'interactive', async () => {
    const backend = await openBackend(summary, credentials, {
      onHostKey: hostKeyRecorder(deps, summary, (fingerprint, recorded) => {
        hostKey = { fingerprint, recorded };
      }),
    });
    if (!backend.ok) return backend;
    try {
      return await backend.val.list('/');
    } finally {
      await backend.val.close();
    }
  });
  if (!listed.ok) return listed;
  return ok({ entries: listed.val.length, ...(hostKey ? { hostKey } : {}) });
}
