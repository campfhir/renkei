/**
 * why: a chunk boundary does not respect two things. A sample is two bytes and
 * a chunk may end after one of them, so the odd byte is carried into the next.
 * A chunk may be far shorter than is worth a source node of its own
 * (speech-queue.ts), so bytes accumulate until a segment is at least
 * `minSamples` long, and whatever is left goes out at the end.
 *
 * why: pure, so it can be tested without a network or Web Audio.
 */

/** invariant: little-endian signed 16-bit samples in, floats in [-1, 1] out. */
export function pcm16ToFloat(bytes: Uint8Array): Float32Array<ArrayBuffer> {
  const view = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength - (bytes.byteLength % 2)
  );
  const samples = new Float32Array(view.byteLength / 2);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = view.getInt16(index * 2, true) / 0x8000;
  }
  return samples;
}

export class PcmSegmenter {
  private carry: Uint8Array | null = null;
  private pending: Float32Array<ArrayBuffer>[] = [];
  private pendingLength = 0;

  constructor(private readonly minSamples: number) {}

  /** invariant: null until enough bytes have arrived for a segment. */
  push(bytes: Uint8Array): Float32Array<ArrayBuffer> | null {
    let whole = bytes;
    if (this.carry) {
      whole = new Uint8Array(this.carry.length + bytes.length);
      whole.set(this.carry, 0);
      whole.set(bytes, this.carry.length);
      this.carry = null;
    }
    if (whole.length % 2 === 1) {
      this.carry = whole.slice(whole.length - 1);
      whole = whole.subarray(0, whole.length - 1);
    }
    if (whole.length === 0) return null;
    const samples = pcm16ToFloat(whole);
    this.pending.push(samples);
    this.pendingLength += samples.length;
    if (this.pendingLength < this.minSamples) return null;
    return this.take();
  }

  /** invariant: called at the end of the stream; null when nothing is left. */
  flush(): Float32Array<ArrayBuffer> | null {
    // why: a trailing odd byte is not a sample; it is dropped.
    this.carry = null;
    return this.pendingLength > 0 ? this.take() : null;
  }

  private take(): Float32Array<ArrayBuffer> {
    const out = new Float32Array(this.pendingLength);
    let at = 0;
    for (const part of this.pending) {
      out.set(part, at);
      at += part.length;
    }
    this.pending = [];
    this.pendingLength = 0;
    return out;
  }
}
