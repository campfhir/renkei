/**
 * Saving a file back where it was copied from. A file a tool brought in
 * from SharePoint or OneDrive (artifact-source.ts) is a copy of its own
 * here; this writes the copy as it is now over the original, as a new
 * version there, so the original's address, sharing and history stay.
 * It goes out on the connection that read it: the person's own, or the
 * organization's account while that still may make changes.
 *
 * Nothing is merged: what the original became since the copy was taken is
 * under the new version in its own history, not in the file.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import type { ArtifactAccess } from './artifact-access';
import { isSourceConnector, type ArtifactSourceView } from './artifact-source';
import { readAttachmentBytes, type ReadBytesError } from './attachments';
import { currentVersionOf } from './artifact-versions';
import { executeUpload } from '@/lib/upload-executors';

/** What the editor shows of where a file came from; null for a file copied from nowhere. */
export async function sourceViewOf(artifactId: string): Promise<ArtifactSourceView | null> {
  const source = await getDataStore().artifacts.getSource(artifactId);
  if (!source || !isSourceConnector(source.connector)) return null;
  return { connector: source.connector, webUrl: source.webUrl, savedVersion: source.savedVersion };
}

export type SaveBackOutcome =
  | { ok: true; savedVersion: number }
  | { ok: false; reason: 'no-source' }
  | { ok: false; reason: 'unreadable'; error: ReadBytesError }
  | { ok: false; reason: 'refused'; detail: string };

/** Writes the file as it is now over its original; `subject` is the owner asking. */
export async function saveArtifactBack(
  subject: string,
  access: ArtifactAccess,
  now: Date
): Promise<SaveBackOutcome> {
  const store = getDataStore();
  const source = await store.artifacts.getSource(access.row.id);
  if (!source) return { ok: false, reason: 'no-source' };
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
  await store.artifacts.markSourceSaved(access.row.id, version, now);
  return { ok: true, savedVersion: version };
}
