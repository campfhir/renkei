/**
 * A project's file has arrived in its SharePoint folder: the last step
 * of the move a project manager starts by choosing the folder
 * (apps/web/lib/projects/moving.ts starts one transfer per file, and
 * the transfer handler calls this when Graph says the file is whole).
 *
 * The copy is checked first — SharePoint must hold every byte — and
 * only then does the project point at it there instead of at the
 * library file. The library file is then deleted, unless something
 * other than this project still uses it: a chat it was sent in, a space
 * it is attached to, a person it is shared with, or another project.
 * Then it stays in its owner's library and only leaves the project.
 */

import { getDataStore, type ArtifactRecord, type FileTransferRecord } from '@renkei/db';
import type { BlobStore } from '@renkei/blob-store';
import { delegateClient } from '@renkei/delegate-client';
import { isString } from '@renkei/guards';
import { logger } from '../logger';
import { whoIs } from '../log-actor';

const COMPONENT = 'projects/file-moves';

export interface ProjectFileArrival {
  projectId: string;
  driveId: string;
  /** The transfer that carried it; its owner is who moved it. */
  transfer: FileTransferRecord;
  /** The file as Graph answered the last piece with it. */
  item: Record<string, unknown>;
}

/** What besides this project still uses a library file, in words; null when nothing does. */
export async function stillUsed(artifact: ArtifactRecord): Promise<string | null> {
  const store = getDataStore();
  if (artifact.chatId !== null) return 'it was sent in a chat';
  const [spaces, shared, projects] = await Promise.all([
    store.artifacts.referenceCounts([artifact.id]),
    store.resourceGrants.activeGrantees('artifact', artifact.id),
    store.projects.listFileProjects(artifact.id),
  ]);
  if (spaces.length > 0) return 'a space holds it';
  if (shared.length > 0) return 'it is shared with someone';
  if (projects.length > 0) return 'another project holds it';
  return null;
}

/** The library file, for everyone: its row, its bytes, its shares and its key. */
async function deleteLibraryFile(artifact: ArtifactRecord, blobs: BlobStore): Promise<void> {
  const store = getDataStore();
  if (!(await store.artifacts.delete(artifact.id))) return;
  await blobs.deleteObject(artifact.blobKey);
  await store.resourceGrants.deleteForResource('artifact', artifact.id);
  if (artifact.keyKind === 'artifact')
    await delegateClient().deleteResourceKey({ kind: 'artifact', resourceId: artifact.id });
}

export async function projectFileArrived(
  arrival: ProjectFileArrival,
  blobs: BlobStore
): Promise<void> {
  const { projectId, driveId, transfer, item } = arrival;
  const store = getDataStore();
  const about = {
    component: COMPONENT,
    ...(await whoIs(transfer.ownerSubject)),
    file: transfer.filename,
    projectId,
    transferId: transfer.id,
  };

  if (!isString(item.id) || item.size !== transfer.sizeBytes) {
    logger.warn(
      '"{file}", moved to SharePoint by {actor}, is not whole there ({there} of {bytes} bytes); the project still keeps its own copy',
      {
        ...about,
        there: typeof item.size === 'number' ? item.size : 'none',
        bytes: transfer.sizeBytes,
      }
    );
    return;
  }
  const artifact = await store.artifacts.get(transfer.artifactId);
  if (!artifact) return;

  const pointer = await store.projects.fileMoved(projectId, artifact.id, {
    driveId,
    itemId: item.id,
    filename: isString(item.name) ? item.name : transfer.filename,
    contentType: artifact.contentType,
    sizeBytes: transfer.sizeBytes,
    webUrl: isString(item.webUrl) ? item.webUrl : '',
  });
  if (!pointer) {
    logger.info(
      '"{file}" was taken off its project while {actor} moved it to SharePoint; the copy stays in SharePoint and the project was not changed',
      about
    );
    return;
  }

  const used = await stillUsed(artifact);
  if (used) {
    logger.info(
      '{actor} moved "{file}" of a project to SharePoint; the library file was kept because {used}',
      { ...about, used }
    );
    return;
  }
  await deleteLibraryFile(artifact, blobs);
  logger.info(
    '{actor} moved "{file}" of a project to SharePoint, and the library file was deleted',
    about
  );
}
