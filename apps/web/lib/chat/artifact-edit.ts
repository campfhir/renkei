/**
 * Small edits to a file's own bytes with no model in the way
 * (@renkei/document-edit): the file read into an outline of parts and
 * fields, and a list of operations applied to it. Anyone who may read
 * the file may read its outline; only the owner changes it, and every
 * change is a version (artifact-versions.ts).
 *
 * An edit names the version it was made against. A file that has moved
 * on since — another tab, the model's own edit — refuses it, so one
 * person's change is never applied to a file they were not looking at.
 */

import { getDataStore } from '@renkei/db';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import {
  EditError,
  applyEdits,
  editableKind,
  readOutline,
  type DocumentOutline,
  type EditErrorCode,
  type EditOp,
} from '@renkei/document-edit';
import type { ArtifactAccess } from './artifact-access';
import { replaceArtifactBytes, type VersionAuthor } from './artifact-library';
import { currentVersionOf, earlierVersion } from './artifact-versions';
import { readFileBytes } from './artifact-save-back';
import { readAttachmentBytes, type AttachmentRow } from './attachments';
import type { OutboundRedactor } from './outbound-redaction';

/** A file larger than this is not opened for editing. */
export const MAX_EDITABLE_BYTES = 50 * 1024 * 1024;

export type ArtifactEditError =
  | EditErrorCode
  | 'FORBIDDEN'
  /** The file has changed since the version the edit was made against. */
  | 'STALE'
  | 'TOO_LARGE'
  | 'CONTENT_KEY'
  | 'STORE';

export interface ArtifactOutline {
  version: number;
  outline: DocumentOutline;
}

const refused = (code: ArtifactEditError, message: string) => err(code, { message });

async function bytesOf(
  access: ArtifactAccess,
  version: number | null = null
): Promise<Result<Uint8Array, ArtifactEditError>> {
  const { row } = access;
  if (!editableKind(row.filename)) {
    return refused('UNSUPPORTED', 'This kind of file cannot be edited here.');
  }
  // An earlier version is read from its own bytes; the newest is the row's.
  const earlier = version === null ? null : await earlierVersion(row, version);
  const file = earlier ?? row;
  if (file.sizeBytes > MAX_EDITABLE_BYTES) {
    return refused('TOO_LARGE', 'The file is too large to edit here.');
  }
  // Only its owner fetches a dropped copy again: it is read on their connection.
  const bytes =
    earlier || access.role !== 'owner'
      ? await readAttachmentBytes(
          { blobKey: file.blobKey, sizeBytes: file.sizeBytes },
          access.cipher
        )
      : await readFileBytes(row.ownerSubject, row.id, row, access.cipher);
  if (bytes.ok) return ok(bytes.val);
  return bytes.err.type === 'CONTENT_KEY'
    ? refused('CONTENT_KEY', 'The file is sealed under a key this session cannot open.')
    : refused('STORE', 'The file is unavailable.');
}

/** The file's outline as it is, or as it was at `version`. */
export async function readArtifactOutline(
  access: ArtifactAccess,
  version: number | null = null
): Promise<Result<ArtifactOutline, ArtifactEditError>> {
  const current = await currentVersionOf(access.row.id);
  if (version !== null && (version < 1 || version > current)) {
    return refused('NO_SUCH_TARGET', 'No such version.');
  }
  const bytes = await bytesOf(access, version);
  if (!bytes.ok) return bytes;
  try {
    const outline = await readOutline(access.row.filename, bytes.val);
    return ok({ version: version ?? current, outline });
  } catch (error) {
    if (error instanceof EditError) return refused(error.code, error.message);
    throw error;
  }
}

export async function editArtifact(input: {
  access: ArtifactAccess;
  ops: EditOp[];
  /** The version the person, or the model, was looking at. */
  baseVersion: number;
  maxBytes: number;
  redactor: OutboundRedactor | null;
  author?: VersionAuthor;
}): Promise<
  Result<
    ArtifactOutline & { row: AttachmentRow; summary: string; moved: Record<string, string | null> },
    ArtifactEditError
  >
> {
  const { access } = input;
  if (access.role !== 'owner') {
    return refused('FORBIDDEN', 'Only the file’s owner can change it.');
  }
  if ((await currentVersionOf(access.row.id)) !== input.baseVersion) {
    return refused('STALE', 'The file has changed since you opened it.');
  }
  const bytes = await bytesOf(access);
  if (!bytes.ok) return bytes;
  let applied;
  try {
    applied = await applyEdits(access.row.filename, bytes.val, input.ops);
  } catch (error) {
    if (error instanceof EditError) return refused(error.code, error.message);
    throw error;
  }
  const replaced = await replaceArtifactBytes({
    access,
    bytes: applied.bytes,
    contentType: access.row.contentType,
    filename: access.row.filename,
    // An edit may grow a file a little past what an upload may be.
    maxBytes: Math.max(input.maxBytes, MAX_EDITABLE_BYTES),
    redactor: input.redactor,
    author: input.author,
    summary: applied.summary,
  });
  if (!replaced.ok) {
    return replaced.err.type === 'CONTENT_KEY'
      ? refused('CONTENT_KEY', 'The file is sealed under a key this session cannot open.')
      : refused('STORE', 'The file could not be saved.');
  }
  // What is pinned to a part follows it to its new id.
  await getDataStore().artifacts.remapComments(access.row.id, applied.moved);
  return ok({
    row: replaced.val,
    version: await currentVersionOf(access.row.id),
    outline: applied.outline,
    summary: applied.summary,
    moved: applied.moved,
  });
}

/** The HTTP status each refusal answers with. */
export const EDIT_ERROR_STATUS: Record<ArtifactEditError, number> = {
  UNREADABLE: 422,
  NO_SUCH_TARGET: 409,
  UNSUPPORTED: 415,
  INVALID: 400,
  FORBIDDEN: 403,
  STALE: 409,
  TOO_LARGE: 413,
  CONTENT_KEY: 409,
  STORE: 502,
};
