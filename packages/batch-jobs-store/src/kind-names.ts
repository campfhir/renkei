/**
 * invariant: both sides must agree on this string byte for byte. apps/web's
 * batch_start_document_pipeline writes it into `batch_jobs.kind`, and
 * apps/worker's batch-jobs/kinds.ts dispatches on it. The handler itself
 * (discover/runItem) stays worker-only.
 */

export const DOCUMENT_OCR_PIPELINE_KIND = 'document-ocr-pipeline';
