/**
 * A bot's face: the letters and the colour its round badge shows wherever
 * it appears — its card, its page, a chat it speaks in. Both come from the
 * bot alone (its name and id), so the same bot looks the same on every
 * screen and to every person, with nothing stored.
 *
 * Pure: a component maps `tone` to its classes (components/bot-face.tsx).
 */

/** How many colours faces are dealt from. */
export const FACE_TONES = 6;

export interface BotFaceLook {
  /** One or two capital letters: the first letters of its first two words. */
  letters: string;
  /** Which of the FACE_TONES colours, 0-based. */
  tone: number;
}

export function botFace(id: string, name: string): BotFaceLook {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => [...word].find((char) => /[\p{L}\p{N}]/u.test(char)) ?? '')
    .filter(Boolean);
  const letters = (words.length > 1 ? words[0] + words[1] : (words[0] ?? '?')).toUpperCase();
  // A small string hash: the same id always lands on the same colour.
  let hash = 0;
  for (const char of id) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 2147483647;
  return { letters, tone: hash % FACE_TONES };
}
