/**
 * why: shared by the batch_start_document_pipeline MCP tool
 * (apps/web/lib/mcp-tools/batch-jobs/index.ts, for an agent) and the plain
 * POST route (apps/web/app/api/batch-jobs/route.ts, for a human using the
 * "start a batch job" form), so the two paths cannot drift.
 */

import {
  createBatch,
  enqueueDiscover,
  DOCUMENT_OCR_PIPELINE_KIND,
  type BatchJobRow,
} from '@renkei/batch-jobs-store';
import { batchJobsQueue } from '@renkei/queue';

export type DocumentGrouping =
  { strategy: 'whole-file' } | { strategy: 'filename-pattern'; pattern: string };

/**
 * invariant: what happens to a source file once its document is staged.
 *
 * why: `move` may name another share. The pipeline reads the bytes for OCR
 * anyway, so a cross-share move is write-there-then-remove-here, with SMB
 * vs SFTP left to the fileshare worker like every other operation.
 */
export type AfterProcessing =
  { action: 'keep' } | { action: 'delete' } | { action: 'move'; shareId: string; path: string };

export interface DocumentPipelineConfig {
  shareId: string;
  path: string;
  grouping: DocumentGrouping;
  /** invariant: consult and maintain the processed-files ledger (default true). */
  skipProcessed: boolean;
  afterProcessing: AfterProcessing;
}

export interface StartDocumentOcrPipelineInput {
  subject: string;

  name: string;
  shareId: string;
  /** invariant: from the share root; defaults to "/". */
  path?: string;
  grouping: DocumentGrouping;
  /** invariant: default true. */
  skipProcessed?: boolean;
  /** invariant: default keep. */
  afterProcessing?: AfterProcessing;
  /** invariant: set when this run was spawned by a schedule firing, not a one-off start. */
  scheduleId?: string;
}

/** invariant: the one shape both batches and schedules store, never assembled by hand elsewhere. */
export function documentPipelineConfig(input: {
  shareId: string;
  path?: string;
  grouping: DocumentGrouping;
  skipProcessed?: boolean;
  afterProcessing?: AfterProcessing;
}): DocumentPipelineConfig {
  return {
    shareId: input.shareId,
    path: input.path || '/',
    grouping: input.grouping,
    skipProcessed: input.skipProcessed ?? true,
    afterProcessing: input.afterProcessing ?? { action: 'keep' },
  };
}

export async function startDocumentOcrPipeline(
  input: StartDocumentOcrPipelineInput
): Promise<BatchJobRow> {
  const batch = await createBatch({
    subject: input.subject,
    name: input.name,
    kind: DOCUMENT_OCR_PIPELINE_KIND,
    config: { ...documentPipelineConfig(input) },
    scheduleId: input.scheduleId,
  });
  await enqueueDiscover(batchJobsQueue().producer, batch.id);
  return batch;
}
