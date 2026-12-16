/**
 * why: the worker writes `agent_notifications.meta` for the three batch kinds
 * (apps/worker/src/batch-jobs/lifecycle.ts, `BatchNotificationMeta`). The feed,
 * the toasts and the notifications page share this parser so a row from an
 * older or newer worker degrades to "just the headline" rather than a crash:
 * jsonb hands back whatever was stored, and a shape written by the next deploy
 * must not break the page reading it today.
 *
 * invariant: pure and client-safe: no database, no Node imports.
 */

import { isRecord } from '@renkei/guards';

export const BATCH_NOTIFICATION_KINDS = [
  'batch_started',
  'batch_finished',
  'batch_failed',
] as const;

/**
 * invariant: the row kinds a deployment or health change writes
 * (@renkei/ci-blocks `changeKind`).
 */
export function isDeploymentNotificationKind(kind: string): boolean {
  return kind.startsWith('deployment_') || kind.startsWith('app_');
}

export function isBatchNotificationKind(kind: string): boolean {
  return BATCH_NOTIFICATION_KINDS.some((known) => known === kind);
}

export interface BatchNotificationMeta {
  batchId: string;
  kind: string;
  /** example: 'Document OCR pipeline'. It is what the row shows; `kind` is the handler name. */
  kindLabel: string;
  name: string;
  status: string;
  total: number | null;
  succeeded: number;
  failed: number;
  skipped: number;
  error: string | null;
  scheduleId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const strOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value ? value : null;
const int = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback;

/**
 * invariant: null unless the meta names a batch, the one field nothing can be
 * shown without, since it is what the row links to. Everything else defaults.
 */
export function parseBatchNotificationMeta(raw: unknown): BatchNotificationMeta | null {
  if (!isRecord(raw)) return null;
  const batchId = str(raw.batchId);
  if (!batchId) return null;
  const kind = str(raw.kind);
  return {
    batchId,
    kind,
    kindLabel: str(raw.kindLabel) || kind,
    name: str(raw.name),
    status: str(raw.status),
    total:
      typeof raw.total === 'number' && Number.isFinite(raw.total) ? Math.trunc(raw.total) : null,
    succeeded: int(raw.succeeded),
    failed: int(raw.failed),
    skipped: int(raw.skipped),
    error: strOrNull(raw.error),
    scheduleId: strOrNull(raw.scheduleId),
    startedAt: strOrNull(raw.startedAt),
    finishedAt: strOrNull(raw.finishedAt),
  };
}

export function batchNotificationHref(meta: BatchNotificationMeta): string {
  return `/batch-jobs/${meta.batchId}`;
}

/**
 * example: "12/40 (11 ok, 1 failed)", the fragment the batch pages use. Empty
 * before totals are known (a started row).
 */
export function batchNotificationProgress(meta: BatchNotificationMeta): string {
  if (meta.total === null) return '';
  if (meta.total === 0) return 'nothing to process';
  const done = meta.succeeded + meta.failed + meta.skipped;
  const skipped = meta.skipped > 0 ? `, ${meta.skipped} skipped` : '';
  return `${done}/${meta.total} (${meta.succeeded} ok, ${meta.failed} failed${skipped})`;
}

/**
 * why: shared by the toast and the page so the two never disagree on the line
 * naming what a notification came from.
 */
export function notificationSourceLabel(row: {
  kind: string;
  agentName: string | null;
  meta?: unknown;
}): string {
  if (isBatchNotificationKind(row.kind)) {
    const meta = parseBatchNotificationMeta(row.meta);
    return meta ? `Batch job · ${meta.kindLabel}` : 'Batch job';
  }
  // why: a deployment reported or an application's health changed
  // (apps/worker/src/deployments/changes.ts): no agent is behind it.
  if (isDeploymentNotificationKind(row.kind)) return 'Deployments';
  // why: nothing here has an agent behind it. The headline already names who
  // shared it or that a reply landed, so "An agent" would just be wrong.
  if (
    row.kind === 'chat_shared' ||
    row.kind === 'chat_reply' ||
    row.kind === 'chat_permission' ||
    row.kind.startsWith('artifact_') ||
    row.kind.startsWith('project_') ||
    row.kind.startsWith('change_')
  ) {
    return 'Renkei';
  }
  return row.agentName ?? 'A bot';
}
