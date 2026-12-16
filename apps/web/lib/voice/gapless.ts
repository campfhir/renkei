/**
 * why: a vendor pads each piece with silence (an MP3 encoder's priming frames
 * at the front, a breath's worth at the back), and joined as they come, two
 * sentences have half a second of nothing between them, a very different thing
 * from the pause the same voice makes inside one request. So each piece is cut
 * to its sound with a small margin, and a fixed, natural gap is put between
 * pieces instead.
 *
 * why: pure, so speech-queue.ts can be the only place that touches Web Audio
 * and this can be tested without it.
 */

/** invariant: below this a sample is silence: −40 dBFS. */
const SILENCE = 0.01;
/** why: kept before the first sound, so a soft consonant is not clipped. */
export const LEAD_MARGIN_S = 0.03;
/**
 * why: kept after the last sound: the tail of the voice, not the vendor's
 * padding.
 */
export const TAIL_MARGIN_S = 0.06;
/**
 * why: the silence placed between two pieces is a sentence break, as the voice
 * itself would make one.
 */
export const PIECE_GAP_S = 0.18;
/** why: the ramps at each end of a piece, so a cut never clicks. */
export const FADE_S = 0.008;

export interface SoundBounds {
  /** invariant: seconds into the piece where playback starts. */
  offset: number;
  /** invariant: seconds of it to play. */
  duration: number;
}

/**
 * why: a piece with no sound at all is played whole: something the vendor sent
 * is better than nothing, and a silent piece is rare enough not to be worth a
 * special case.
 */
export function soundBounds(samples: Float32Array, sampleRate: number): SoundBounds {
  const whole = { offset: 0, duration: samples.length / sampleRate };
  const start = soundStart(samples, sampleRate);
  if (start === null) return whole;
  const end = soundEnd(samples, sampleRate) ?? whole.duration;
  return { offset: start, duration: end - start };
}

/**
 * invariant: seconds into `samples`; null when there is no sound in them at
 * all.
 *
 * why: for a piece arriving in segments (speech-queue.ts) this is asked of each
 * segment until one has sound: the silent ones before it are the vendor's
 * padding, not played.
 */
export function soundStart(samples: Float32Array, sampleRate: number): number | null {
  for (let index = 0; index < samples.length; index += 1) {
    if (Math.abs(samples[index]) > SILENCE) {
      return Math.max(0, index / sampleRate - LEAD_MARGIN_S);
    }
  }
  return null;
}

/**
 * invariant: seconds into `samples`, capped at the end; null when there is no
 * sound.
 *
 * why: asked of a streamed piece's last segment, to cut the padding after it.
 */
export function soundEnd(samples: Float32Array, sampleRate: number): number | null {
  for (let last = samples.length - 1; last >= 0; last -= 1) {
    if (Math.abs(samples[last]) > SILENCE) {
      return Math.min(samples.length / sampleRate, (last + 1) / sampleRate + TAIL_MARGIN_S);
    }
  }
  return null;
}

/**
 * why: a piece that arrived late (the vendor was slow) starts as soon as the
 * clock allows, and the gap after it is measured from its own end, not from a
 * schedule it missed.
 */
export function nextStart(previousEnd: number, now: number, lead: number): number {
  return Math.max(previousEnd + PIECE_GAP_S, now + lead);
}
