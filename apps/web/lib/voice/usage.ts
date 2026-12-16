/**
 * invariant: the voice ledger (migration 110) gets one row per call to the
 * speech service, after the vendor has answered, attributed to the person
 * who asked.
 *
 * why: best-effort, like `recordLlmCall`. A ledger row that could not be
 * written is logged and the audio still reaches the person, because a
 * reply they cannot hear is worse than a count that is short.
 *
 * security: content-free by construction. The text read and the words
 * recognised never come near this file; only how much of each.
 */

import { getDataStore } from '@renkei/db';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

export type VoiceUsageKind = 'speech' | 'transcription';

export interface RecordVoiceUsageInput {
  subject: string;
  kind: VoiceUsageKind;
  /** invariant: characters sent to be spoken (`speech`); 0 for a transcription. */
  characters?: number;
  /**
   * invariant: milliseconds of audio sent to be recognised (`transcription`),
   * or delivered to the person's speaker (`speech`): the time they listened.
   */
  audioMs?: number;
  provider: string;
  voice?: string | null;
  locale?: string | null;
}

/** invariant: right only for a constant-bitrate encoding (MP3 at `kbps`). */
export function encodedDurationMs(byteLength: number, kbps: number): number {
  if (!(kbps > 0)) return 0;
  return Math.max(0, Math.round((byteLength * 8) / kbps));
}

/** invariant: the bytes are a 16-bit mono PCM WAV with a 44-byte header. */
export function wavDurationMs(byteLength: number, sampleRate = 16_000): number {
  const header = 44;
  const bytesPerSecond = sampleRate * 2;
  return Math.max(0, Math.round(((byteLength - header) * 1000) / bytesPerSecond));
}

export async function recordVoiceUsage(input: RecordVoiceUsageInput): Promise<void> {
  try {
    await getDataStore().usage.recordVoice({
      subject: input.subject,
      kind: input.kind,
      characters: Math.max(0, Math.round(input.characters ?? 0)),
      audioMs: Math.max(0, Math.round(input.audioMs ?? 0)),
      provider: input.provider.slice(0, 32),
      voice: input.voice ? input.voice.slice(0, 120) : null,
      locale: input.locale ? input.locale.slice(0, 16) : null,
    });
  } catch (error) {
    logger.warn(
      "{actor}'s voice {kind} was not recorded as usage; the usage report undercounts it: {error}",
      {
        component: 'web/voice-usage',
        ...(await whoIs(input.subject)),
        kind: input.kind,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
}
