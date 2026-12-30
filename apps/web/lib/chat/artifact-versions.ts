/**
 * A file's versions: what it was each time it changed (migration 264).
 * The artifact's row is the file as it is now; `replaceArtifactBytes`
 * records a version on every change, whoever made it — a person
 * replacing the file, an edit in the editor, the model's edit tool, a
 * restore. Anyone who may read the file may read its versions; only the
 * owner brings one back, and bringing one back is itself a new version.
 */

import { getDataStore, type ArtifactVersionRecord } from '@renkei/db';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { ArtifactAccess } from './artifact-access';
import {
  replaceArtifactBytes,
  type ArtifactActError,
  type VersionAuthor,
} from './artifact-library';
import { readAttachmentBytes, type AttachmentRow } from './attachments';
import type { OutboundRedactor } from './outbound-redaction';

/** One version as the version list shows it. */
export interface ArtifactVersionView {
  version: number;
  summary: string;
  /** Null when the viewer made it themselves. */
  authorName: string | null;
  authorKind: 'person' | 'model';
  sizeBytes: number;
  createdAt: string;
  current: boolean;
}

/** Newest first. A file that never changed has the one version it is. */
export async function listArtifactVersions(
  viewerSubject: string,
  row: AttachmentRow
): Promise<ArtifactVersionView[]> {
  const store = getDataStore();
  const versions = await store.artifacts.listVersions(row.id);
  if (versions.length === 0) {
    return [
      {
        version: 1,
        summary: 'Original',
        authorName: await nameFor(viewerSubject, [row.ownerSubject]).then(
          (names) => names.get(row.ownerSubject) ?? null
        ),
        authorKind: row.origin === 'model' ? 'model' : 'person',
        sizeBytes: row.sizeBytes,
        createdAt: row.updatedAt.toISOString(),
        current: true,
      },
    ];
  }
  const names = await nameFor(viewerSubject, [
    ...new Set(versions.map((version) => version.authorSubject)),
  ]);
  const newest = versions[0].version;
  return versions.map((version) => ({
    version: version.version,
    summary: version.summary,
    authorName: names.get(version.authorSubject) ?? null,
    authorKind: version.authorKind === 'model' ? 'model' : 'person',
    sizeBytes: version.sizeBytes,
    createdAt: version.createdAt.toISOString(),
    current: version.version === newest,
  }));
}

/** Names of everyone but the viewer, who needs no name for themselves. */
async function nameFor(viewerSubject: string, subjects: string[]): Promise<Map<string, string>> {
  const others = subjects.filter((subject) => subject !== viewerSubject);
  if (others.length === 0) return new Map();
  const identities = await getDataStore().identities.listBySubjects(others);
  return new Map(identities.map((row) => [row.subject, row.displayName ?? row.email]));
}

/** The number the file is at now: 1 for a file that never changed. */
export async function currentVersionOf(artifactId: string): Promise<number> {
  const versions = await getDataStore().artifacts.listVersions(artifactId);
  return versions[0]?.version ?? 1;
}

/**
 * One earlier version, for a download or a look: null when the file has
 * no such version, or when it is the file as it is now (which the
 * artifact's own row serves).
 */
export async function earlierVersion(
  row: AttachmentRow,
  version: number
): Promise<ArtifactVersionRecord | null> {
  const found = await getDataStore().artifacts.getVersion(row.id, version);
  return found && found.blobKey !== row.blobKey ? found : null;
}

/** The owner brings an earlier version back as the newest one. */
export async function restoreArtifactVersion(input: {
  access: ArtifactAccess;
  version: number;
  maxBytes: number;
  redactor: OutboundRedactor | null;
  author?: VersionAuthor;
}): Promise<Result<AttachmentRow, ArtifactActError>> {
  const { access } = input;
  if (access.role !== 'owner') return err('FORBIDDEN' as const);
  const version = await earlierVersion(access.row, input.version);
  if (!version) return err('NOT_FOUND' as const);
  const bytes = await readAttachmentBytes(
    { blobKey: version.blobKey, sizeBytes: version.sizeBytes },
    access.cipher
  );
  if (!bytes.ok) {
    return err(bytes.err.type === 'CONTENT_KEY' ? ('CONTENT_KEY' as const) : ('STORE' as const));
  }
  const restored = await replaceArtifactBytes({
    access,
    bytes: bytes.val,
    contentType: version.contentType,
    filename: version.filename,
    maxBytes: Math.max(input.maxBytes, bytes.val.byteLength),
    redactor: input.redactor,
    author: input.author,
    summary: `Restored version ${version.version}`,
  });
  return restored.ok ? ok(restored.val) : restored;
}

/**
 * The owner undoes back to an earlier version: the file is that version
 * again and the ones after it are forgotten, so no version is added (a
 * restore, above, adds one).
 */
export async function undoArtifactTo(input: {
  access: ArtifactAccess;
  version: number;
  maxBytes: number;
  redactor: OutboundRedactor | null;
}): Promise<Result<AttachmentRow, ArtifactActError>> {
  const { access } = input;
  if (access.role !== 'owner') return err('FORBIDDEN' as const);
  const version = await earlierVersion(access.row, input.version);
  if (!version) return err('NOT_FOUND' as const);
  const bytes = await readAttachmentBytes(
    { blobKey: version.blobKey, sizeBytes: version.sizeBytes },
    access.cipher
  );
  if (!bytes.ok) {
    return err(bytes.err.type === 'CONTENT_KEY' ? ('CONTENT_KEY' as const) : ('STORE' as const));
  }
  return replaceArtifactBytes({
    access,
    bytes: bytes.val,
    contentType: version.contentType,
    filename: version.filename,
    maxBytes: Math.max(input.maxBytes, bytes.val.byteLength),
    redactor: input.redactor,
    rewindTo: version.version,
  });
}
