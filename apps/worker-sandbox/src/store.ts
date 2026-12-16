/**
 * invariant: bytes never pass through here (server.ts has the disk side).
 * Every function takes tenantId + subject explicitly and filters on both, the
 * same no-cross-caller-reads discipline upload_slots and the fileshare store
 * already keep.
 *
 * why: a staged file that carries a `batchId` is still scoped by (tenantId,
 * subject) for every read, but its quota is checked against a separate pool
 * keyed by (tenantId, batchId), so a document-ocr-pipeline batch staging
 * thousands of pages is never measured against, or crowds out, the same
 * person's ordinary interactive scratch space.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, type SandboxFileRecord } from '@renkei/db';
import type { SandboxFileSummary } from '@renkei/connector-sandbox';

export interface SandboxTarget {
  subject: string;
  /**
   * invariant: the scratch space within the subject's: `chat:<id>`,
   * `space:<id>`, or '' / absent for the person's own. A file is listed, read
   * and deleted only from the scope it was staged in (or, for a batch's file,
   * by its batch).
   */
  scope?: string;
}

export interface StageFileInput extends SandboxTarget {
  filename: string;
  contentType: string | null;
  sizeBytes: number;
  storageKey: string;
  source: string;
  batchId: string | null;
  expiresAt: Date;
}

function toSummary(record: SandboxFileRecord): SandboxFileSummary {
  return {
    id: record.id,
    filename: record.filename,
    contentType: record.contentType,
    sizeBytes: record.sizeBytes,
    source: record.source,
    batchId: record.batchId,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
  };
}

export interface StoredFile {
  id: string;
  filename: string;
  contentType: string | null;
  storageKey: string;
}

function toStored(record: SandboxFileRecord): StoredFile {
  return {
    id: record.id,
    filename: record.filename,
    contentType: record.contentType,
    storageKey: record.storageKey,
  };
}

export async function insertFile(input: StageFileInput): Promise<SandboxFileSummary> {
  const record = await getDataStore().sandboxFiles.insert({
    id: randomUUID(),
    subject: input.subject,
    scope: input.scope ?? '',
    filename: input.filename,
    contentType: input.contentType,
    sizeBytes: input.sizeBytes,
    storageKey: input.storageKey,
    source: input.source,
    batchId: input.batchId,
    expiresAt: input.expiresAt,
  });
  return toSummary(record);
}

export async function listFiles(
  target: SandboxTarget,
  batchId?: string
): Promise<SandboxFileSummary[]> {
  return (await getDataStore().sandboxFiles.list(target.subject, target.scope ?? '', batchId)).map(
    toSummary
  );
}

export async function totalStagedBytes(target: SandboxTarget): Promise<number> {
  return getDataStore().sandboxFiles.totalBytesForSubject(target.subject);
}

export async function countFiles(target: SandboxTarget): Promise<number> {
  return getDataStore().sandboxFiles.countForSubject(target.subject);
}

/**
 * why: a batch's pool is not subject-scoped: its owning subject already
 * governs every row's read access, so the quota pool doesn't need to repeat
 * that filter.
 */
export async function totalStagedBytesForBatch(batchId: string): Promise<number> {
  return getDataStore().sandboxFiles.totalBytesForBatch(batchId);
}

export async function countFilesForBatch(batchId: string): Promise<number> {
  return getDataStore().sandboxFiles.countForBatch(batchId);
}

export async function getFile(
  target: SandboxTarget,
  fileId: string
): Promise<StoredFile | undefined> {
  const record = await getDataStore().sandboxFiles.get(target.subject, target.scope ?? '', fileId);
  return record ? toStored(record) : undefined;
}

export async function deleteFile(
  target: SandboxTarget,
  fileId: string
): Promise<StoredFile | undefined> {
  const record = await getDataStore().sandboxFiles.delete(
    target.subject,
    target.scope ?? '',
    fileId
  );
  return record ? toStored(record) : undefined;
}

/** invariant: the sweep deletes each one's bytes, then this row. */
export async function listExpired(limit: number): Promise<(StoredFile & { expiresAt: Date })[]> {
  const records = await getDataStore().sandboxFiles.listExpired(new Date(), limit);
  return records.map((record) => ({ ...toStored(record), expiresAt: record.expiresAt }));
}

export async function deleteById(id: string): Promise<void> {
  await getDataStore().sandboxFiles.deleteById(id);
}
