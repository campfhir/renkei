/**
 * invariant: this package only reads and writes batch_jobs / batch_job_items
 * rows, shared between whatever creates a batch (an MCP tool in apps/web) and
 * whatever runs it (the queue handlers in
 * apps/worker/src/handlers/batch-jobs.ts). Which handler runs a batch's `kind`
 * is worker-only: apps/worker/src/batch-jobs/kinds.ts.
 */

export {
  createBatch,
  getBatch,
  listBatches,
  beginDiscovery,
  failBatch,
  completeEmptyBatch,
  activateBatch,
  insertItem,
  claimItem,
  getItem,
  recordItemOutcome,
  listItems,
  TERMINAL_BATCH_STATUSES,
  isTerminalBatchStatus,
} from './store';
export type {
  BatchJobRow,
  BatchJobItemRow,
  CreateBatchInput,
  InsertItemOptions,
  ListBatchesOptions,
  ItemOutcome,
  ListItemsOptions,
} from './store';

export { enqueueDiscover, enqueueItem, BATCH_JOB_SOURCE } from './enqueue';

export { DOCUMENT_OCR_PIPELINE_KIND } from './kind-names';

export { batchKindLabel, describeBatchOutcome } from './describe';

export {
  findProcessedByPath,
  findProcessedHashes,
  matchesProcessedStat,
  recordProcessedFiles,
} from './processed-files';
export type { ProcessedFileInput, ProcessedFileRow } from './processed-files';

export {
  createSchedule,
  getSchedule,
  listSchedules,
  updateSchedule,
  deleteSchedule,
  isDuplicateScheduleName,
} from './schedules';
export type { BatchJobScheduleRow, CreateScheduleInput, UpdateScheduleInput } from './schedules';
