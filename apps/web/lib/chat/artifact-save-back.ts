/**
 * A file brought in from SharePoint or OneDrive (artifact-source.ts) lives
 * there. What is kept here is one copy of it as it is: for the picture in
 * the chat, for search, for the model to read, and to hold the changes
 * made in the editor until they are saved. Its history is the original's.
 *
 * - Opening it takes the original as it is now, when the copy holds
 *   nothing unsaved (`refreshFromOriginal`).
 * - Save writes the copy over the original as a new version there, on the
 *   connection that read it: the person's own, or the organization's
 *   account while that still may make changes. The versions kept here
 *   while it was being changed are then dropped; the file reads as
 *   version 1 again, in step with the original.
 * - Nothing is merged. So an original that someone changed while the copy
 *   held unsaved changes is not written over unasked: the save is refused
 *   as `changed`, and the owner chooses — write over it all the same
 *   (`overwrite`), or take the original as it is now (`takeOriginal`),
 *   giving up what was not saved.
 * - The copy of a file in an archived chat is dropped, and fetched again
 *   by whichever reader next finds it gone (`fetchCopyAgain`).
 * - The versions listed, and restored, are the original's
 *   (`listOriginalVersions`, `restoreOriginalVersion`).
 */

import { randomUUID } from 'node:crypto';
import { resolveTenantBlobStore } from '@renkei/blob-store';
import { getDataStore, type ArtifactSourceRecord } from '@renkei/db';
import { graphDownload } from '@renkei/connector-microsoft';
import type { OutboundRedactor } from './outbound-redaction';
import { getOrgSettings } from '@renkei/settings';
import { resolveArtifactAccess, type ArtifactAccess } from './artifact-access';
import { createOutboundRedactor } from './outbound-redaction';
import { replaceArtifactBytes } from './artifact-library';
import {
  SOURCE_NAME,
  isSourceConnector,
  type ArtifactSourceView,
  type OriginalVersionView,
} from './artifact-source';
import { readAttachmentBytes, type AttachmentRow, type ReadBytesError } from './attachments';
import type { ContentCipher } from './content-crypto';
import { currentVersionOf } from './artifact-versions';
import { executeUpload } from '@/lib/upload-executors';
import {
  graphGet,
  graphPost,
  rec,
  resolveGraphAccess,
  resolveOrganizationGraphAccess,
  str,
  values,
  type GraphAccess,
} from '@/lib/mcp-tools/graph/client';

/** What the editor shows of where a file came from; null for a file copied from nowhere. */
export async function sourceViewOf(artifactId: string): Promise<ArtifactSourceView | null> {
  const source = await getDataStore().artifacts.getSource(artifactId);
  if (!source || !isSourceConnector(source.connector)) return null;
  return { connector: source.connector, webUrl: source.webUrl, savedVersion: source.savedVersion };
}

/** Graph on the connection that read the file: the organization's account, or the person's own. */
function graphFor(subject: string, source: ArtifactSourceRecord): Promise<GraphAccess | string> {
  return source.organizationAccountId
    ? resolveOrganizationGraphAccess({ subject }, source.organizationAccountId)
    : resolveGraphAccess({ subject });
}

const itemPath = (source: ArtifactSourceRecord): string =>
  `/drives/${encodeURIComponent(source.driveId)}/items/${encodeURIComponent(source.itemId)}`;

const tagOf = (item: Record<string, unknown>): string | null =>
  str(item.cTag) || str(item.eTag) || null;

/** The original's content tag now; null when it could not be asked or gives none. */
async function tagNow(
  subject: string,
  access: GraphAccess,
  source: ArtifactSourceRecord
): Promise<string | null> {
  const item = await graphGet({ subject }, access.auth, `${itemPath(source)}?$select=id,cTag,eTag`);
  return item.ok ? tagOf(item.body) : null;
}

/**
 * Whether the original moved on since this file last matched it. Only a
 * tag that is known on both sides and differs says so: a copy taken
 * before tags were kept, or an original that gives none, cannot be told.
 */
export function originalChanged(known: string | null, now: string | null): boolean {
  return known !== null && now !== null && known !== now;
}

/**
 * The copy and the original are the same again, the original at
 * `contentTag`: the versions kept here go, with their bytes, and the file
 * reads as version 1.
 */
async function inStep(artifactId: string, contentTag: string | null, now: Date): Promise<void> {
  const artifacts = getDataStore().artifacts;
  const keys = await artifacts.dropVersions(artifactId);
  await artifacts.markSourceSaved(artifactId, 1, now, contentTag);
  const store = await resolveTenantBlobStore();
  if (store.ok) for (const key of keys) await store.val.deleteObject(key);
}

/** Whether the copy holds changes the original does not: only then is there anything to save. */
async function unsaved(source: ArtifactSourceRecord): Promise<boolean> {
  return source.savedVersion !== (await currentVersionOf(source.artifactId));
}

export type SaveBackOutcome =
  | { ok: true; savedVersion: number }
  | { ok: false; reason: 'no-source' }
  /** Someone changed the original since; nothing was written. */
  | { ok: false; reason: 'changed' }
  | { ok: false; reason: 'unreadable'; error: ReadBytesError }
  | { ok: false; reason: 'refused'; detail: string };

/**
 * Writes the file as it is now over its original; `subject` is the owner
 * asking. `overwrite` writes over an original that changed since.
 */
export async function saveArtifactBack(
  subject: string,
  access: ArtifactAccess,
  options: { overwrite: boolean; now: Date }
): Promise<SaveBackOutcome> {
  const store = getDataStore();
  const source = await store.artifacts.getSource(access.row.id);
  if (!source) return { ok: false, reason: 'no-source' };
  const graph = await graphFor(subject, source);
  if (typeof graph === 'string') return { ok: false, reason: 'refused', detail: graph };
  if (!options.overwrite) {
    if (originalChanged(source.contentTag, await tagNow(subject, graph, source))) {
      return { ok: false, reason: 'changed' };
    }
  }
  const bytes = await readAttachmentBytes(access.row, access.cipher);
  if (!bytes.ok) return { ok: false, reason: 'unreadable', error: bytes.err.type };
  const outcome = await executeUpload(
    {
      id: randomUUID(),
      subject,
      account_id: '',
      kind: source.connector === 'onedrive' ? 'onedrive-document' : 'sharepoint-document',
      destination: {
        driveId: source.driveId,
        replaceItemId: source.itemId,
        ...(source.organizationAccountId
          ? { organizationAccountId: source.organizationAccountId }
          : {}),
      },
      filename: access.row.filename,
      content_type: access.row.contentType,
    },
    Buffer.from(bytes.val)
  );
  if (!outcome.ok) return { ok: false, reason: 'refused', detail: outcome.detail };
  await inStep(access.row.id, await tagNow(subject, graph, source), options.now);
  return { ok: true, savedVersion: 1 };
}

export type TakeOriginalOutcome =
  | { ok: true; row: AttachmentRow; version: number }
  | { ok: false; reason: 'no-source' }
  | { ok: false; reason: 'refused'; detail: string };

/**
 * Takes the original as it is now in place of the copy here, whatever
 * the copy held unsaved. The two then match.
 */
export async function takeOriginal(
  subject: string,
  access: ArtifactAccess,
  options: { now: Date; maxBytes: number; redactor: OutboundRedactor | null }
): Promise<TakeOriginalOutcome> {
  const store = getDataStore();
  const source = await store.artifacts.getSource(access.row.id);
  if (!source || !isSourceConnector(source.connector)) return { ok: false, reason: 'no-source' };
  const place = SOURCE_NAME[source.connector];
  const graph = await graphFor(subject, source);
  if (typeof graph === 'string') return { ok: false, reason: 'refused', detail: graph };
  const downloaded = await graphDownload(graph.auth, source.driveId, source.itemId, {
    lane: 'interactive',
  });
  if (!downloaded.ok) {
    return {
      ok: false,
      reason: 'refused',
      detail:
        downloaded.err.type === 'CONTENT_TOO_LARGE'
          ? `The file in ${place} is now too large to bring in.`
          : `The file could not be read from ${place}.`,
    };
  }
  const replaced = await replaceArtifactBytes({
    access,
    bytes: downloaded.val.bytes,
    contentType: access.row.contentType,
    filename: null,
    maxBytes: Math.max(options.maxBytes, downloaded.val.bytes.byteLength),
    redactor: options.redactor,
    summary: `Took the file as it is in ${place}`,
  });
  if (!replaced.ok) {
    return { ok: false, reason: 'refused', detail: 'The file could not be replaced here.' };
  }
  await inStep(access.row.id, tagOf(downloaded.val.item), options.now);
  return { ok: true, row: replaced.val, version: 1 };
}

/**
 * For the owner opening the file: when the copy holds nothing unsaved and
 * the original has moved on, the original is taken. True when it was, and
 * the caller's row is then out of date.
 */
export async function refreshFromOriginal(
  subject: string,
  access: ArtifactAccess,
  options: { now: Date; maxBytes: number; redactor: OutboundRedactor | null }
): Promise<boolean> {
  if (access.role !== 'owner') return false;
  const source = await getDataStore().artifacts.getSource(access.row.id);
  if (!source || (await unsaved(source))) return false;
  const graph = await graphFor(subject, source);
  if (typeof graph === 'string') return false;
  if (!originalChanged(source.contentTag, await tagNow(subject, graph, source))) return false;
  return (await takeOriginal(subject, access, options)).ok;
}

/** The original's versions, newest first; null when they could not be asked for. */
export async function listOriginalVersions(
  subject: string,
  artifactId: string
): Promise<OriginalVersionView[] | null> {
  const source = await getDataStore().artifacts.getSource(artifactId);
  if (!source) return null;
  const graph = await graphFor(subject, source);
  if (typeof graph === 'string') return null;
  const listed = await graphGet({ subject }, graph.auth, `${itemPath(source)}/versions`);
  if (!listed.ok) return null;
  return values(listed.body).map((entry, index) => ({
    id: str(entry.id),
    by: str(rec(rec(entry.lastModifiedBy).user).displayName) || null,
    at: str(entry.lastModifiedDateTime),
    sizeBytes: typeof entry.size === 'number' ? entry.size : 0,
    current: index === 0,
  }));
}

/**
 * Brings an earlier version of the original back as its newest, there,
 * and takes it here. Refused while the copy holds unsaved changes: they
 * would be lost without a word.
 */
export async function restoreOriginalVersion(
  subject: string,
  access: ArtifactAccess,
  versionId: string,
  options: { now: Date; maxBytes: number; redactor: OutboundRedactor | null }
): Promise<TakeOriginalOutcome> {
  const source = await getDataStore().artifacts.getSource(access.row.id);
  if (!source) return { ok: false, reason: 'no-source' };
  if (await unsaved(source)) {
    return { ok: false, reason: 'refused', detail: 'Save your changes first.' };
  }
  const graph = await graphFor(subject, source);
  if (typeof graph === 'string') return { ok: false, reason: 'refused', detail: graph };
  const restored = await graphPost(
    { subject },
    graph.auth,
    `${itemPath(source)}/versions/${encodeURIComponent(versionId)}/restoreVersion`,
    {}
  );
  if (!restored.ok) return { ok: false, reason: 'refused', detail: restored.error };
  return takeOriginal(subject, access, options);
}

/** What taking the original needs of the organization's settings. */
export async function takeOptions() {
  const settingsResult = await getOrgSettings();
  const settings = settingsResult.ok ? settingsResult.val : null;
  return {
    now: new Date(),
    maxBytes: settings?.maxAttachmentBytes ?? 20_971_520,
    redactor: settings ? createOutboundRedactor(settings) : null,
  };
}

/**
 * For a reader that found the copy's bytes gone (an archived chat's are
 * dropped, lib/chat/store.ts): fetches the original again, as its owner.
 * The access to read with afterwards, the row's bytes being new ones; null
 * when the file has no original, the reader is not its owner, or it could
 * not be fetched — the reader then says the file is not available.
 */
export async function fetchCopyAgain(
  subject: string,
  artifactId: string
): Promise<ArtifactAccess | null> {
  const access = await resolveArtifactAccess(subject, artifactId);
  if (!access || access.role !== 'owner') return null;
  const taken = await takeOriginal(subject, access, await takeOptions());
  return taken.ok ? resolveArtifactAccess(subject, artifactId) : null;
}

/**
 * A file's bytes for a reader acting as `subject`: as kept, or, when the
 * copy of a SharePoint or OneDrive file is gone, as fetched again.
 */
export async function readFileBytes(
  subject: string,
  artifactId: string,
  file: { blobKey: string; sizeBytes?: number },
  cipher: ContentCipher
): Promise<Awaited<ReturnType<typeof readAttachmentBytes>>> {
  const bytes = await readAttachmentBytes(file, cipher);
  if (bytes.ok || bytes.err.type !== 'NOT_FOUND') return bytes;
  const again = await fetchCopyAgain(subject, artifactId);
  return again ? readAttachmentBytes(again.row, again.cipher) : bytes;
}
