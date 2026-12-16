/**
 * why: sensitivity is the whole question when the person makes a sound while
 * the assistant is busy. Cut the reply on every sound and a cough, a "mm-hm" or
 * a chair ends every answer; never cut it and the person has to press Stop to
 * get a word in. Loudness is not the judge: the recorder's speech detector only
 * knows that something is louder than the room, and whether it is words is what
 * the speech recognizer says.
 *
 * invariant: three rules, one utterance at a time. A reply being read aloud is
 * interrupted only once the person has said words (the recorder's
 * `onSpeechHeld` hands over the sound so far, and the transcript of it
 * decides); what they said is then sent as the next message. A reply still
 * being worked out (the model thinking, a tool call running, nothing of the
 * answer read yet) is never interrupted by talking: what is said queues as the
 * next message and goes out when the reply is done, so the person can add to
 * what they asked without throwing the work away. A sound under the assistant's
 * voice that never became words (a "yeah", a cough) is dropped, so it neither
 * cuts the reply nor lands in the chat as text; one that did become words by
 * the time it closed (a throat cleared, then a sentence) cuts the reply then,
 * and is sent.
 *
 * invariant: a permission ask is outside all three: while the turn is parked
 * behind one, what is said is the answer to it (voice-mode.tsx).
 *
 * why: pure, so the rules can be pinned in a test without a microphone.
 */

export interface AssistantState {
  /**
   * invariant: words of the reply are being read aloud right now, or are about
   * to be.
   */
  responding: boolean;
  /** invariant: the turn is waiting on a permission ask; speech answers it. */
  asking: boolean;
}

export interface Utterance {
  /** invariant: the reply was being read aloud when the sound began. */
  overVoice: boolean;
  interrupted: boolean;
}

/**
 * invariant: what a listener says without taking the floor. An utterance made
 * only of these is agreement or attention, not an interruption, and under the
 * assistant's voice not a message either.
 */
const BACKCHANNEL = new Set([
  'yeah',
  'yep',
  'yup',
  'yes',
  'no',
  'nope',
  'ok',
  'okay',
  'k',
  'mhm',
  'mm',
  'mmm',
  'hm',
  'hmm',
  'hmmm',
  'uh',
  'um',
  'huh',
  'aha',
  'ah',
  'oh',
  'ooh',
  'right',
  'sure',
  'alright',
  'all',
  'fine',
  'good',
  'great',
  'cool',
  'nice',
  'wow',
  'true',
  'exactly',
  'i',
  'see',
  'got',
  'it',
  'thanks',
  'thank',
  'you',
  'please',
  'go',
  'on',
  'ahead',
  'continue',
]);

export function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .split(/[^\p{L}\p{N}']+/u)
    .map((word) => word.replace(/^'+|'+$/g, ''))
    .filter((word) => word.length > 0);
}

/**
 * invariant: how many words a snippet must have before it is compared against
 * the reply as a possible echo.
 */
const ECHO_MIN_WORDS = 3;

/**
 * invariant: an empty transcript means the recognizer heard no speech.
 *
 * why: three or more words that are a run of the reply being read (`spoken`)
 * are the speaker heard through the microphone, not the person; echo
 * cancellation is imperfect.
 */
export function readsAsWords(text: string, spoken = ''): boolean {
  const words = wordsOf(text);
  if (words.length === 0) return false;
  if (words.every((word) => BACKCHANNEL.has(word))) return false;
  if (words.length >= ECHO_MIN_WORDS && spoken) {
    const phrase = ` ${words.join(' ')} `;
    const reply = ` ${wordsOf(spoken).join(' ')} `;
    if (reply.includes(phrase)) return false;
  }
  return true;
}

export function beginUtterance(assistant: AssistantState): Utterance {
  return { overVoice: assistant.responding && !assistant.asking, interrupted: false };
}

/**
 * why: only over a reply being read, and never during an ask. Over a reply
 * still being worked out nothing is ever cut, since what is said will queue, so
 * nothing is asked of the recognizer yet.
 */
export function holdWorthJudging(assistant: AssistantState): boolean {
  return assistant.responding && !assistant.asking;
}

export function holdUtterance(
  utterance: Utterance,
  assistant: AssistantState,
  heard: string,
  spoken = ''
): boolean {
  if (!holdWorthJudging(assistant)) return false;
  if (!readsAsWords(heard, spoken)) return false;
  utterance.interrupted = true;
  return true;
}

export type CloseDecision = 'send' | 'interrupt' | 'drop';

/**
 * invariant: `send`: a message, as any utterance is. `interrupt`: it began
 * under the assistant's voice, was not judged words in time, but reads as words
 * now and the reply is still being read; cut it, then send. `drop`: a sound
 * under the voice from start to finish that never became words.
 */
export function closeUtterance(
  utterance: Utterance,
  assistant: AssistantState,
  heard: string,
  spoken = ''
): CloseDecision {
  if (assistant.asking) return 'send';
  if (!utterance.overVoice || utterance.interrupted) return 'send';
  if (!readsAsWords(heard, spoken)) return 'drop';
  if (assistant.responding) {
    utterance.interrupted = true;
    return 'interrupt';
  }
  return 'send';
}
