/**
 * invariant: nothing here touches a database. The two usage pages' viewers
 * (client components) import it.
 */

export interface VoiceUserRow {
  subject: string;
  label: string;
  /**
   * invariant: characters of replies read to them, which is what the vendor
   * bills.
   */
  speechCharacters: number;
  /**
   * invariant: milliseconds of those replies delivered to their speaker, which
   * is how long they listened.
   */
  speechMs: number;
  speechCalls: number;
  /** invariant: milliseconds of their own voice recognised. */
  transcriptionMs: number;
  transcriptionCalls: number;
}

export interface RankedVoiceUserRow extends VoiceUserRow {
  /**
   * invariant: 1-based, among everyone with any of that measure in the window.
   */
  rank: number;
}

/**
 * invariant: `speech` is listening (replies read), `transcription` is speaking.
 */
export type VoiceMeasure = 'speech' | 'transcription';

/** invariant: both boards rank by time, listened or spoken. */
export function voiceMeasureOf(row: VoiceUserRow, by: VoiceMeasure): number {
  return by === 'speech' ? row.speechMs : row.transcriptionMs;
}

export function rankVoiceUsers(
  rows: readonly VoiceUserRow[],
  by: VoiceMeasure,
  subject: string | null,
  top = 5
): { top: RankedVoiceUserRow[]; selected: RankedVoiceUserRow | null } {
  const ranked = rows
    .filter((row) => voiceMeasureOf(row, by) > 0)
    .sort(
      (left, right) =>
        voiceMeasureOf(right, by) - voiceMeasureOf(left, by) ||
        left.label.localeCompare(right.label)
    )
    .map((row, index) => ({ ...row, rank: index + 1 }));
  return {
    top: ranked.slice(0, top),
    selected: subject === null ? null : (ranked.find((row) => row.subject === subject) ?? null),
  };
}

/**
 * invariant: `gapAtRank` is the rank before which an ellipsis says ranks were
 * skipped, or null when none were.
 */
export function boardRows(
  top: RankedVoiceUserRow[],
  selected: RankedVoiceUserRow | null
): { rows: RankedVoiceUserRow[]; gapAtRank: number | null } {
  if (selected === null || top.some((row) => row.subject === selected.subject)) {
    return { rows: top, gapAtRank: null };
  }
  return {
    rows: [...top, selected],
    gapAtRank: selected.rank > top.length + 1 ? selected.rank : null,
  };
}

/** example: `42s`, `3m 12s`, `1h 04m`. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.round(Math.max(0, ms) / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours === 0) return `${minutes}m ${seconds.toString().padStart(2, '0')}s`;
  return `${hours}h ${minutes.toString().padStart(2, '0')}m`;
}
