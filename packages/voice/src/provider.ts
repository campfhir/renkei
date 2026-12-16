/**
 * invariant: the chat, its routes and the preferences page speak only this
 * contract. Which service answers is the org's business (`config.ts`), and
 * swapping Azure for another vendor is a new file beside `azure-speech.ts`
 * plus one case in `createVoiceProvider`.
 *
 * why: deliberately narrow. No streaming recognition session, no SSML in
 * the request: the immersive voice mode cuts the microphone into utterances
 * in the browser and transcribes each one whole, which every vendor can do
 * with one HTTP call, told the language or asked to hear which one it was.
 * A vendor-specific extra (styles, pitch) belongs in the vendor file until
 * a second vendor needs it too.
 */

export interface VoiceInfo {
  /** invariant: the identifier the vendor wants back in a synthesis request. */
  id: string;
  name: string;
  /** invariant: BCP-47, e.g. `en-US`. */
  locale: string;
  gender: 'female' | 'male' | 'neutral' | null;
  /**
   * invariant: in the vendor's words when it has any ("Warm, friendly ·
   * conversation, customer service"), for a picker to show and search; null
   * when the vendor says nothing.
   */
  description: string | null;
  /** invariant: speaks other languages than its own well, so a language change need not drop it. */
  multilingual: boolean;
}

/**
 * invariant: `mp3` is played once it has all arrived; `pcm` is the raw
 * samples (PCM_SAMPLE_RATE, 16-bit, mono) the browser can play from the
 * first chunk.
 *
 * why: `pcm` is eight times the bytes, so it is only for a piece the person
 * is waiting on.
 */
export type SpeechFormat = 'mp3' | 'pcm';
/** invariant: samples a second of `pcm` audio, every vendor's: what the browser plays it at. */
export const PCM_SAMPLE_RATE = 24_000;

export interface SynthesisRequest {
  text: string;
  /** invariant: a `VoiceInfo.id`; the vendor chooses when null. */
  voice: string | null;
  /** invariant: 1 is the vendor's natural pace; 0.5 is half speed, 2 double. */
  rate: number;
  /** why: some vendors need the text's language beside the voice. */
  locale: string;
  /** invariant: `mp3` when absent (see SpeechFormat). */
  format?: SpeechFormat;
  signal?: AbortSignal;
}

export interface SynthesisResult {
  contentType: string;
  body: ReadableStream<Uint8Array>;
  /**
   * invariant: the encoding's constant bitrate; absent for a variable-rate
   * encoding.
   *
   * why: it turns the bytes streamed into seconds of audio for the usage
   * ledger without decoding.
   */
  bitrateKbps?: number;
}

export interface TranscriptionRequest {
  /** invariant: the recording's bytes, whole; an utterance is a few hundred KB at most. */
  audio: ArrayBuffer;
  /** invariant: the routes accept only 16 kHz mono PCM WAV. */
  contentType: string;
  /**
   * invariant: the BCP-47 language to recognise or, with `detectLanguage`,
   * the one to fall back to when the vendor cannot tell which was spoken.
   */
  locale: string;
  detectLanguage: boolean;
  signal?: AbortSignal;
}

export interface TranscriptionResult {
  /** invariant: empty when the vendor heard no speech. */
  text: string;
  /** invariant: the language the words were recognised in; null when the vendor did not say. */
  locale: string | null;
}

export type VoiceErrorKind =
  | 'auth'
  | 'not_found'
  | 'rate_limit'
  | 'invalid_request'
  | 'timeout'
  | 'network'
  | 'provider_error';

export interface VoiceError {
  kind: VoiceErrorKind;
  message: string;
}

export type VoiceOutcome<T> = { ok: true; val: T } | { ok: false; error: VoiceError };

export interface VoiceProvider {
  readonly kind: string;
  listVoices(signal?: AbortSignal): Promise<VoiceOutcome<VoiceInfo[]>>;
  synthesize(request: SynthesisRequest): Promise<VoiceOutcome<SynthesisResult>>;
  transcribe(request: TranscriptionRequest): Promise<VoiceOutcome<TranscriptionResult>>;
}

/** why: one fetch shape for the vendor files, so tests can hand in a fake. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** invariant: the playback speeds a person may pick; anything outside is clamped. */
export const MIN_RATE = 0.5;
export const MAX_RATE = 2;

export function clampRate(rate: unknown): number {
  const value = typeof rate === 'number' && Number.isFinite(rate) ? rate : 1;
  return Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round(value * 100) / 100));
}

export function errorKindOf(status: number, body: string): VoiceErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limit';
  if (status === 400 || status === 413 || status === 415 || status === 422) {
    return 'invalid_request';
  }
  if (/invalid[_ ]?(api[_ ]?)?key|unauthorized|access denied/i.test(body)) return 'auth';
  return 'provider_error';
}

export function fetchFailure(error: unknown): VoiceError {
  if (error instanceof Error && error.name === 'AbortError') {
    return { kind: 'timeout', message: 'The voice service did not answer in time.' };
  }
  return {
    kind: 'network',
    message: error instanceof Error ? error.message : 'The voice service could not be reached.',
  };
}
