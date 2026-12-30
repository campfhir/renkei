/**
 * Files in the knowledge index: one entry for each file a person has
 * uploaded or a chat has made (provider `artifact`, ref the file's id),
 * kept in step with the file by this sweep.
 *
 * An entry is the file's NAME and its DIGEST (the summary and keywords
 * stored in the clear on its row, docs/artifacts-design.md), never its
 * text: that stays sealed under the file's own key, which this process
 * does not hold. A file with no digest is found by its name alone.
 *
 * A sweep rather than a hook on each write, because a file's row is
 * written from many places (an upload, a model's file, a rename, a new
 * version, a digest landing, a hand-over, a chat deleted with its files,
 * a transfer arriving in another worker) and a hook missed in one of them
 * is an entry that is silently wrong. Here the comparison is the rule:
 * every file whose entry is missing or was made from another name, owner
 * or digest gets it written again, and an entry whose file is gone is
 * deleted. That also indexes the files from before this existed, a batch
 * a pass.
 *
 * The entry's scope is the file's owner, which is what a search proposes
 * by; who may read a hit is still asked of the file itself when it is
 * shown (the web app's verifier).
 */

import { getDataStore, type ArtifactIndexRecord } from '@renkei/db';
import {
  FILE_KNOWLEDGE_PROVIDER,
  deleteObjectChunks,
  ingestObjectChunks,
  resolveEmbeddingProvider,
} from '@renkei/knowledge';
import { logger } from '../logger';

const COMPONENT = 'files/index-sweep';

/** A file is searchable within about this long of landing or changing. */
export const FILE_INDEX_SWEEP_INTERVAL_MS = 60_000;

/** Files written per pass: one embedding call each. */
const BATCH = 100;

/**
 * An entry is one chunk, so its ref is the file's id and nothing else:
 * that is what the comparison joins on. A digest is a few sentences; this
 * only bounds a summary that is not.
 */
const MAX_CHARS = 4_000;

/** What is embedded and searched: the name as a heading over the summary. */
export function fileIndexContent(file: Pick<ArtifactIndexRecord, 'filename' | 'summary'>): string {
  const summary = (file.summary ?? '').trim();
  return (summary ? `# ${file.filename}\n\n${summary}` : `# ${file.filename}`).slice(0, MAX_CHARS);
}

export function fileIndexMetadata(file: ArtifactIndexRecord): Record<string, unknown> {
  return {
    kind: 'file',
    title: file.filename,
    fileName: file.filename,
    artifactId: file.id,
    // Whose it is: a search proposes a person their own files by this.
    scopeKey: file.ownerSubject,
    origin: file.origin,
    mimeType: file.contentType,
    url: `/chat/artifacts?artifact=${file.id}`,
    stamp: file.stamp,
  };
}

export async function sweepFileIndex(): Promise<void> {
  const store = getDataStore();

  // Entries of files that are gone go first, embedder or not.
  let removed = 0;
  for (const refId of await store.artifacts.listIndexOrphans(BATCH)) {
    const deleted = await deleteObjectChunks(FILE_KNOWLEDGE_PROVIDER, refId);
    if (deleted.ok) removed += 1;
  }

  // No embedding provider: nothing can be indexed, and that is the
  // organization's setting, not a fault to report every minute.
  const embedder = await resolveEmbeddingProvider();
  const pending = embedder ? await store.artifacts.listIndexPending(BATCH) : [];

  let indexed = 0;
  for (const file of pending) {
    if (!embedder) break;
    const ingested = await ingestObjectChunks(
      embedder,
      {
        provider: FILE_KNOWLEDGE_PROVIDER,
        refId: file.id,
        content: fileIndexContent(file),
        metadata: fileIndexMetadata(file),
        sourceAt: file.updatedAt.toISOString(),
      },
      // The digest's keywords or none: no second model is asked about a file.
      { maxChars: MAX_CHARS, overlap: 0, keywords: file.keywords.length > 0 ? file.keywords : null }
    );
    if (!ingested.ok) {
      // The embedder or the store is failing, and would for the rest of
      // the batch too: stop, and the next pass starts from the same file.
      logger.warn(
        'the file index stopped after {indexed} of {pending} file(s): {error}; the rest are tried again on the next pass',
        {
          component: COMPONENT,
          indexed,
          pending: pending.length,
          artifactId: file.id,
          error: ingested.err.message ?? ingested.err.type,
        }
      );
      break;
    }
    indexed += 1;
  }

  if (indexed > 0 || removed > 0) {
    logger.info(
      'the file index took in {indexed} file(s) by name and digest, and dropped {removed} whose file was deleted',
      { component: COMPONENT, indexed, removed }
    );
  }
}
