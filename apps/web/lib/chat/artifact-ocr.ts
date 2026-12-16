/**
 * why: the run goes in the background (Next's `after()`); the text is sealed
 * under the file's own key as it is for chat uploads, and the digest is written
 * from it, which is what search reads.
 *
 * invariant: progress is the run's start (artifacts.ocr_started_at), and the
 * estimate is built from the timings of runs that finished
 * (artifact-ocr-estimate.ts).
 */

import { getDataStore } from '@renkei/db';
import { getOrgSettings } from '@renkei/settings';
import { resolveMistralOcrConfig } from '@renkei/connector-mistral-ocr';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { createOutboundRedactor } from '@/lib/chat/outbound-redaction';
import { artifactCipher, type ArtifactAccess } from './artifact-access';
import { digestPendingArtifacts } from './artifact-digest';
import { getAttachments, isOcrCandidate, ocrOne } from './attachments';
import { estimateOcrRemaining, type OcrEstimate, type OcrSample } from './artifact-ocr-estimate';

/**
 * invariant: a run that has not finished in this long is treated as dead, and
 * may be started again.
 */
export const OCR_STALE_MS = 15 * 60_000;

const OCR_SAMPLE_LIMIT = 200;

export type OcrRefusal = 'unsupported' | 'unconfigured' | 'running';

export function ocrRefusalFor(access: ArtifactAccess): OcrRefusal | null {
  const row = access.row;
  if (!isOcrCandidate(row.filename, row.contentType)) return 'unsupported';
  return null;
}

/**
 * invariant: the update is conditional, so two requests at once start one run
 * between them.
 */
export async function claimArtifactOcr(artifactId: string): Promise<OcrRefusal | null> {
  if (!(await resolveMistralOcrConfig()).ok) return 'unconfigured';
  const now = new Date();
  const claimed = await getDataStore().artifacts.claimOcr(
    artifactId,
    now,
    new Date(now.getTime() - OCR_STALE_MS)
  );
  return claimed ? null : 'running';
}

async function clearStart(artifactId: string): Promise<void> {
  await getDataStore().artifacts.update(artifactId, { ocrStartedAt: null });
}

/**
 * invariant: runs after the response that asked for it; nothing here reports
 * back except the file's own state.
 */
export async function runArtifactOcr(artifactId: string, viewerSubject: string): Promise<void> {
  try {
    const [row] = await getAttachments([artifactId]);
    if (!row) return;
    const cipher = await artifactCipher(row, viewerSubject, 'owner', null);
    if (cipher.unavailable) {
      await clearStart(artifactId);
      return;
    }
    const settings = await getOrgSettings();
    const status = await ocrOne(
      row,
      settings.ok ? createOutboundRedactor(settings.val) : null,
      cipher
    );
    if (status === 'done') {
      await digestPendingArtifacts(viewerSubject, await getAttachments([artifactId]));
    }
  } catch (error) {
    const viewer = await whoIs(viewerSubject);
    logger.error(
      'the OCR read {actor} asked for crashed; the file is no longer marked in progress: {message}',
      {
        component: 'chat/artifact-ocr',
        ...viewer,
        artifactId,
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    await clearStart(artifactId).catch((clearError: unknown) =>
      logger.error(
        'the OCR read {actor} asked for crashed, and the file could not be unmarked; it looks in progress until the next read: {message}',
        {
          component: 'chat/artifact-ocr',
          ...viewer,
          artifactId,
          message: clearError instanceof Error ? clearError.message : String(clearError),
        }
      )
    );
  }
}

/** security: org-wide timings and sizes, never text. */
export async function ocrSamples(): Promise<OcrSample[]> {
  return getDataStore().artifacts.ocrSamples(OCR_SAMPLE_LIMIT);
}

export interface OcrRun {
  startedAt: string;
  elapsedMs: number;
  /** invariant: a run past the stale window; it is shown as stalled and can be started again. */
  stalled: boolean;
  estimate: OcrEstimate;
}

/** invariant: null when no run is in flight. */
export function ocrRunFor(
  startedAt: Date | null,
  sizeBytes: number,
  samples: OcrSample[],
  now: number = Date.now()
): OcrRun | null {
  if (!startedAt) return null;
  const elapsedMs = Math.max(0, now - startedAt.getTime());
  return {
    startedAt: startedAt.toISOString(),
    elapsedMs,
    stalled: elapsedMs > OCR_STALE_MS,
    estimate: estimateOcrRemaining(samples, sizeBytes, elapsedMs),
  };
}
