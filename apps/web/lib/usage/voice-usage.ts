import { getDataStore } from '@renkei/db';
import { labelOf, labelsBySubject } from './org-usage';
import type { UsageWindow } from './user-utilization';
import type { VoiceUserRow } from './voice-window';

export interface VoiceTotals {
  /**
   * invariant: replies read aloud (text to speech): the characters billed and
   * the audio delivered.
   */
  speech: { calls: number; characters: number; audioMs: number };
  /** invariant: the person's own voice recognised (speech to text). */
  transcription: { calls: number; audioMs: number };
}

export const ZERO_VOICE_TOTALS: VoiceTotals = {
  speech: { calls: 0, characters: 0, audioMs: 0 },
  transcription: { calls: 0, audioMs: 0 },
};

export async function getVoiceTotals(
  window: UsageWindow,
  ownerSubject: string | null = null
): Promise<VoiceTotals> {
  const rows = await getDataStore().usage.voiceByKind(window, ownerSubject);
  const speech = rows.find((row) => row.kind === 'speech');
  const transcription = rows.find((row) => row.kind === 'transcription');
  return {
    speech: {
      calls: speech?.calls ?? 0,
      characters: speech?.characters ?? 0,
      audioMs: speech?.audioMs ?? 0,
    },
    transcription: {
      calls: transcription?.calls ?? 0,
      audioMs: transcription?.audioMs ?? 0,
    },
  };
}

export async function getVoiceUsers(window: UsageWindow): Promise<VoiceUserRow[]> {
  const [usage, labels] = await Promise.all([
    getDataStore().usage.voiceBySubject(window),
    labelsBySubject(),
  ]);
  const bySubject = new Map<string, VoiceUserRow>();
  for (const row of usage) {
    const entry = bySubject.get(row.subject) ?? {
      subject: row.subject,
      label: labelOf(labels, row.subject),
      speechCharacters: 0,
      speechMs: 0,
      speechCalls: 0,
      transcriptionMs: 0,
      transcriptionCalls: 0,
    };
    if (row.kind === 'speech') {
      entry.speechCharacters += row.characters;
      entry.speechMs += row.audioMs;
      entry.speechCalls += row.calls;
    } else if (row.kind === 'transcription') {
      entry.transcriptionMs += row.audioMs;
      entry.transcriptionCalls += row.calls;
    }
    bySubject.set(row.subject, entry);
  }
  return [...bySubject.values()];
}
