/**
 * invariant: one row per picture an image generation model drew, written after
 * the provider has answered and the file has been validated and kept,
 * attributed to the person who asked.
 *
 * why: best-effort, like `recordVoiceUsage`. A ledger row that could not be
 * written is logged and the picture still reaches the person.
 *
 * security: content-free by construction. The prompt and the picture never come
 * near this file; only how much.
 */

import { getDataStore } from '@renkei/db';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

/** invariant: the person and org are added by the turn. */
export interface ImageUsageReport {
  /** invariant: the wire dialect the model speaks: 'images' or 'flux'. */
  surface: string;
  provider: string;
  model: string;
  /** invariant: the file as kept, after validation. */
  imageBytes: number;
  width?: number | null;
  height?: number | null;
  /** invariant: tokens the provider billed, when it said. */
  inputTokens?: number;
  outputTokens?: number;
}

export interface RecordImageUsageInput extends ImageUsageReport {
  subject: string;
}

export async function recordImageUsage(input: RecordImageUsageInput): Promise<void> {
  try {
    await getDataStore().usage.recordImage({
      subject: input.subject,
      surface: input.surface.slice(0, 16),
      provider: input.provider.slice(0, 32),
      model: input.model.slice(0, 120),
      imageBytes: Math.max(0, Math.round(input.imageBytes)),
      width: input.width ?? null,
      height: input.height ?? null,
      inputTokens: Math.max(0, Math.round(input.inputTokens ?? 0)),
      outputTokens: Math.max(0, Math.round(input.outputTokens ?? 0)),
    });
  } catch (error) {
    logger.warn(
      "{actor}'s image generation on {model} was not recorded as usage; the usage report undercounts it: {error}",
      {
        component: 'web/image-usage',
        ...(await whoIs(input.subject)),
        surface: input.surface,
        model: input.model,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
}
