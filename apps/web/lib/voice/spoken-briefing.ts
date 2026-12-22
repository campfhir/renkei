/**
 * The person's briefing read aloud, from Home or in a voice conversation:
 * the words asked of the server, cut into pieces for a speech queue, and
 * the queue passed from one page to the next.
 *
 * "Talk it through" is pressed on Home and spoken on the new chat's page.
 * A browser lets a page make sound because of a press, and a queue primed
 * by that press keeps the leave: so Home hands over the queue itself, with
 * the words on their way, and the chat's page takes it as it opens.
 */

import { sendJsonFull } from '@/lib/fetch-json';
import { takeSpeakable } from './sentences';
import type { SpeechQueue } from './speech-queue';

/** The owner tag a queue carries while it reads the briefing. */
export const BRIEFING_OWNER = 'briefing';

/** Said once the briefing has been read, in a conversation about it. */
export const INVITATION = 'What would you like to go into?';

/** POST /api/briefing/read-aloud's answer (lib/briefing/read-aloud.ts). */
export interface SpokenWords {
  greeting: string;
  script: string;
}

export type SpokenAnswer = { data: SpokenWords | null; error: string | null };

export async function askForSpokenBriefing(): Promise<SpokenAnswer> {
  const { data, error } = await sendJsonFull<SpokenWords>('/api/briefing/read-aloud', 'POST');
  return error || !data?.script
    ? { data: null, error: error ?? 'Your briefing could not be read aloud.' }
    : { data, error: null };
}

/** Read it: the first piece alone, so the voice starts while the rest is made. */
export function readBriefingAloud(queue: SpeechQueue, text: string): void {
  queue.begin(BRIEFING_OWNER);
  for (const piece of takeSpeakable(text, { final: true }).chunks) queue.enqueue(piece);
  queue.finish();
}

export interface BriefingHandoff {
  /** The chat it will be talked through in. */
  chatId: string;
  /** Primed by the press on Home. */
  queue: SpeechQueue;
  words: Promise<SpokenAnswer>;
}

let waiting: BriefingHandoff | null = null;

function drop(handoff: BriefingHandoff): void {
  if (waiting !== handoff) return;
  waiting = null;
  handoff.queue.dispose();
}

export function handOverBriefing(handoff: BriefingHandoff): void {
  if (waiting) drop(waiting);
  waiting = handoff;
}

/** What was handed to this chat's page, once; null when it was opened any other way. */
export function takeBriefing(chatId: string): BriefingHandoff | null {
  if (waiting?.chatId !== chatId) return null;
  const taken = waiting;
  waiting = null;
  return taken;
}

/**
 * The page is done with it. React takes a page down and puts it straight
 * back up in development, so it is there to be taken again for a moment
 * before its sound is let go.
 */
export function releaseBriefing(handoff: BriefingHandoff): void {
  handoff.queue.stop();
  handOverBriefing(handoff);
  setTimeout(() => drop(handoff), 0);
}
