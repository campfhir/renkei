/**
 * Saving a file back where it was copied from. A file a tool brought in
 * from SharePoint or OneDrive (artifact-source.ts) is a copy of its own
 * here; this writes the copy as it is now over the original, as a new
 * version there, so the original's address, sharing and history stay.
 * It goes out on the connection that read it: the person's own, or the
 * organization's account while that still may make changes.
 *
 * Nothing is merged. So an original that someone changed since this copy
 * last matched it is not written over unasked: the save is refused as
 * `changed`, and the owner chooses — write over it all the same
 * (`overwrite`), or take the original as it is now as this file's next
 * version (`takeOriginal`), their own changes staying in the versions
 * before it.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, type ArtifactSourceRecord } from '@renkei/db';
import { graphDownload } from '@renkei/connector-microsoft';
import type { OutboundRedactor } from './outbound-redaction';
import type { ArtifactAccess } from './artifact-access';
import { replaceArtifactBytes } from './artifact-library';
import { SOURCE_NAME, isSourceConnector, type ArtifactSourceView } from './artifact-source';
import { readAttachmentBytes, type AttachmentRow, type ReadBytesError } from './attachments';
import { currentVersionOf } from './artifact-versions';
import { executeUpload } from '@/lib/upload-executors';
import {
  graphGet,
  resolveGraphAccess,
  resolveOrganizationGraphAccess,
  str,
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
  // Read before the bytes, so an edit landing meanwhile is not called saved.
  const version = await currentVersionOf(access.row.id);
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
  await store.artifacts.markSourceSaved(
    access.row.id,
    version,
    options.now,
    await tagNow(subject, graph, source)
  );
  return { ok: true, savedVersion: version };
}

export type TakeOriginalOutcome =
  | { ok: true; row: AttachmentRow; version: number }
  | { ok: false; reason: 'no-source' }
  | { ok: false; reason: 'refused'; detail: string };

/**
 * Takes the original as it is now as this file's next version. What the
 * file was here stays in its versions; the two then match, so a change
 * made after this saves back without a question.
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
  const version = await currentVersionOf(access.row.id);
  await store.artifacts.markSourceSaved(
    access.row.id,
    version,
    options.now,
    tagOf(downloaded.val.item)
  );
  return { ok: true, row: replaced.val, version };
}
