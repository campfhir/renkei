/**
 * A chat's file, read for a person who may read it: the chat's own, its
 * space's, or one shared with them (artifact-access.ts decides). Apart
 * from file-attachments.ts so the chat's file store is loaded only by a
 * call that names a chat file.
 */

import { resolveArtifactAccess } from '@/lib/chat/artifact-access';
import { readFileBytes } from '@/lib/chat/artifact-save-back';

export type ChatFileRead =
  | { ok: true; name: string; contentType: string; sizeBytes: number; bytes: Uint8Array }
  | { ok: false; error: string };

export async function readChatFile(
  subject: string,
  fileId: string,
  maxBytes: number
): Promise<ChatFileRead> {
  const access = await resolveArtifactAccess(subject, fileId);
  if (!access) return { ok: false, error: 'it is not a file this person can read.' };
  const { row } = access;
  if (row.sizeBytes > maxBytes) return { ok: false, error: `${row.filename} is too large.` };
  if (!access.cipher) return { ok: false, error: `no key opens ${row.filename} for this person.` };
  const bytes = await readFileBytes(subject, row.id, row, access.cipher);
  if (!bytes.ok) {
    return { ok: false, error: `${row.filename} could not be read (${bytes.err.type}).` };
  }
  return {
    ok: true,
    name: row.filename,
    contentType: row.contentType || 'application/octet-stream',
    sizeBytes: row.sizeBytes,
    bytes: bytes.val,
  };
}
