/**
 * why: dispatch is by `batch_jobs.kind`, so a future batch job type registers
 * itself here and needs no change to the queue handler, the store, or the
 * schema.
 */

import type { BatchJobItemRow, BatchJobRow } from './store';

export interface DiscoverOutcome {
  ok: boolean;
  /** invariant: in the order they should run. */
  items?: Record<string, unknown>[];
  /**
   * invariant: payloads discovery decided not to run. They are recorded as
   * items with status 'skipped' (so the batch page lists them), never
   * enqueued, and each should say why in `skipReason`.
   */
  skipped?: Record<string, unknown>[];
  error?: string;
}

export interface RunItemOutcome {
  ok: boolean;
  /** invariant: true means deliberately not processed (already done by an earlier batch). */
  skipped?: boolean;
  result?: Record<string, unknown>;
  error?: string;
}

export interface BatchJobKindHandler {
  /** invariant: called once per batch. */
  discover(batch: BatchJobRow): Promise<DiscoverOutcome>;
  /** invariant: called once per item, fanned out across the queue. */
  runItem(batch: BatchJobRow, item: BatchJobItemRow): Promise<RunItemOutcome>;
}

const registry = new Map<string, BatchJobKindHandler>();

export function registerBatchJobKind(kind: string, handler: BatchJobKindHandler): void {
  registry.set(kind, handler);
}

export function getBatchJobKind(kind: string): BatchJobKindHandler | undefined {
  return registry.get(kind);
}
