/**
 * why: voice mode does not stream audio to the vendor. It listens locally
 * for the person to start and stop speaking, then sends that one stretch
 * of sound to be recognised whole.
 *
 * why: loudness alone cannot tell a cough or a "mm-hm" from a person
 * talking, so `onSpeechHeld` hands over the sound so far and voice mode
 * interrupts a reply only when the recognizer heard words
 * (lib/voice/barge-in.ts).
 *
 * why: most of the END_FRAMES wait before a close would be dead time, so
 * `onSpeechPause` hands the sound over at PAUSE_FRAMES of quiet. When the
 * utterance closes on that same quiet the words are already back, or
 * nearly, and the reply starts a recognition earlier.
 *
 * why: in `manual` mode (the walkie-talkie preference) the detector decides
 * nothing, so a pause to think is never mistaken for the end of a sentence.
 * Only a long silence (the person walked away or forgot the button) and
 * the length cap close a take unasked.
 *
 * vendor: echo cancellation, noise suppression and automatic gain are each
 * what makes an operating system treat the stream as a call and move a
 * Bluetooth headset to its hands-free profile. A person who turned echo
 * cancellation off did so because of that, so all three go off together.
 *
 * invariant: while the microphone is open the device's audio session is a
 * recording one (audio-session.ts); it is closed the moment the recorder
 * stops.
 */

import { recordingSession } from './audio-session';
import { concat, encodeWav, resample, rms, TARGET_SAMPLE_RATE } from './wav';
import { clientLogger } from '@/lib/client-logger';

export interface RecorderOptions {
  /**
   * invariant: default true. Off, noise suppression and automatic gain are
   * off with it.
   *
   * why: off where the platform's voice-call path degrades playback while
   * the microphone is open (lib/voice/device-settings.ts).
   */
  echoCancellation?: boolean;
  /** invariant: an `audioinput` device id from enumerateDevices; null or unknown is the default. */
  deviceId?: string | null;
  /** invariant: `auto` is the default. */
  mode?: RecorderMode;
  onSpeechStart: () => void;
  /**
   * invariant: once per utterance, in auto mode only, with the sound so far
   * as 16 kHz mono WAV.
   *
   * why: a manual take is words by definition, since a button was pressed
   * for it, and interrupts on `beginTake()` instead.
   */
  onSpeechHeld?: (wav: ArrayBuffer) => void;
  /**
   * invariant: fired once per stretch of quiet, and again after more speech;
   * auto mode only, and only for an utterance long enough to be sent. The
   * sound so far is 16 kHz mono WAV.
   */
  onSpeechPause?: (wav: ArrayBuffer) => void;
  /**
   * invariant: `sameAsPause` means nothing loud since `onSpeechPause` last
   * fired, so a recognition of what it handed over is a recognition of this.
   */
  onUtterance: (wav: ArrayBuffer, durationMs: number, sameAsPause: boolean) => void;
  /**
   * invariant: fires however the utterance closed: sent, or too short to be
   * worth sending; in manual mode, by the button, by silence, or by the cap.
   *
   * why: a Talk button needs it to show itself released.
   */
  onSpeechEnd?: (reason: SpeechEndReason) => void;
  /** invariant: loudness from 0 to 1. Called often. */
  onLevel?: (level: number) => void;
  onError: (message: string) => void;
}

export type RecorderMode = 'auto' | 'manual';
export type SpeechEndReason = 'pause' | 'ended' | 'silence' | 'length';

/** invariant: ~50 ms at 16 kHz. */
const FRAME_SAMPLES = 800;
/** why: kept before a detected start, so the first syllable is not lost. */
const PRE_ROLL_FRAMES = 6;
/** invariant: consecutive loud frames that count as speech starting. */
const START_FRAMES = 3;
/**
 * why: ~0.8 s of loud frames. Short enough that talking over a reply still
 * cuts it within a couple of seconds, recognition included; long enough to
 * hold a word or two for the recognizer to find, and for a cough or a
 * chair scraping to have ended already.
 */
const HELD_FRAMES = 16;
/**
 * why: ~1.2 s of silence. Long enough that a breath, or a pause to find
 * the next word, is not taken for the end of what the person meant to say;
 * the reply is that much later to start, which is the trade. It was 1.6 s;
 * the early hand-off below is what let it come down.
 */
const END_FRAMES = 24;
/**
 * why: ~0.6 s of quiet. Past most breaths, so the hand-off is usually the
 * end of the utterance and its recognition is not wasted; short enough of
 * END_FRAMES that the recognizer has half a second's head start.
 */
const PAUSE_FRAMES = 12;
/** invariant: ten seconds of silence, which closes a manual take unasked. */
const SILENCE_FLOOR_FRAMES = 200;
/** why: less sound than this in an utterance is a click or a cough, not a sentence. */
const MIN_UTTERANCE_MS = 300;
/** why: longer than this is sent as it is, so a monologue still gets an answer. */
const MAX_UTTERANCE_MS = 45_000;
/**
 * why: a manual take may run longer, since the person chose when to stop,
 * up to what the transcription route accepts (2 MiB of 16 kHz mono: ~65 s).
 */
const MAX_TAKE_MS = 60_000;

const FRAME_MS = (FRAME_SAMPLES * 1000) / TARGET_SAMPLE_RATE;
/** invariant: the quietest "loud"; below this a room is silent whatever the floor says. */
const MIN_THRESHOLD = 0.012;

export class UtteranceRecorder {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private node: AudioWorkletNode | ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private pending: Float32Array[] = [];
  private pendingLength = 0;
  private preRoll: Float32Array[] = [];
  private utterance: Float32Array[] = [];
  private loudRun = 0;
  private quietRun = 0;
  /** invariant: what was actually said in the open utterance, pre-roll and pauses aside. */
  private loudFrames = 0;
  /** invariant: `onSpeechHeld` has fired for the open utterance. */
  private held = false;
  /** invariant: `onSpeechPause` has fired for the quiet the open utterance is in. */
  private paused = false;
  private speaking = false;
  private noiseFloor = 0.004;
  private muted = false;
  private holding = false;
  private stopped = true;
  private releaseSession: (() => void) | null = null;
  /** why: bumped by start() and stop(), so an open that outlives its stop() is dropped. */
  private opening = 0;
  private readonly manual: boolean;

  constructor(private readonly options: RecorderOptions) {
    this.manual = options.mode === 'manual';
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!muted) return;
    const taking = this.taking;
    this.reset();
    // why: a take dropped by muting is still over; the button must show it.
    if (taking) this.options.onSpeechEnd?.('ended');
  }

  /**
   * why: on a device without echo cancellation the assistant's own voice
   * would otherwise interrupt itself.
   */
  holdWhileSpeaking(holding: boolean): void {
    this.holding = holding;
  }

  get active(): boolean {
    return !this.stopped;
  }

  get taking(): boolean {
    return this.manual && this.speaking;
  }

  /**
   * why: fires `onSpeechStart` just as a detected start would, so pressing
   * Talk interrupts a reply the same way talking over it does.
   */
  beginTake(): void {
    if (!this.manual || this.speaking) return;
    this.speaking = true;
    this.quietRun = 0;
    this.loudRun = 0;
    this.loudFrames = 0;
    this.held = false;
    this.paused = false;
    this.utterance = [...this.preRoll];
    this.preRoll = [];
    this.options.onSpeechStart();
  }

  endTake(): void {
    if (!this.taking) return;
    this.close(this.durationMs(), 'ended');
  }

  async start(): Promise<boolean> {
    if (!this.stopped) return true;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      clientLogger.warn('voice', 'this browser has no getUserMedia');
      this.options.onError('This browser cannot use the microphone.');
      return false;
    }
    const processing = this.options.echoCancellation ?? true;
    const constraints: MediaTrackConstraints = {
      channelCount: 1,
      echoCancellation: processing,
      noiseSuppression: processing,
      autoGainControl: processing,
    };
    const attempt = (this.opening += 1);
    const releaseSession = recordingSession();
    let stream: MediaStream;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: this.options.deviceId
            ? { ...constraints, deviceId: { exact: this.options.deviceId } }
            : constraints,
        });
      } catch (error) {
        // why: the chosen microphone is gone (unplugged, another machine), and
        // the default is better than nothing.
        if (!this.options.deviceId || !(error instanceof Error)) throw error;
        if (error.name !== 'OverconstrainedError' && error.name !== 'NotFoundError') throw error;
        stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
      }
    } catch (error) {
      releaseSession();
      const denied = error instanceof Error && error.name === 'NotAllowedError';
      if (denied) clientLogger.warn('voice', 'microphone access was refused', error);
      else clientLogger.error('voice', 'the microphone could not be opened', error);
      this.options.onError(
        denied
          ? 'Microphone access was refused. Allow it in the browser to use voice mode.'
          : 'The microphone could not be opened.'
      );
      return false;
    }
    if (attempt !== this.opening) {
      // why: stopped while the microphone was opening, so it is not wanted.
      for (const track of stream.getTracks()) track.stop();
      releaseSession();
      return false;
    }
    this.releaseSession = releaseSession;
    this.stream = stream;
    this.stopped = false;
    const context = new AudioContext();
    this.context = context;
    this.source = context.createMediaStreamSource(stream);
    const onFrames = (frames: Float32Array) => {
      // why: a late block from the worklet after stop() is nothing to judge.
      if (!this.stopped) this.ingest(frames, context.sampleRate);
    };
    try {
      if (!context.audioWorklet) throw new Error('no worklet');
      await context.audioWorklet.addModule('/voice-capture-worklet.js');
      const node = new AudioWorkletNode(context, 'voice-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 1,
      });
      node.port.onmessage = (event: MessageEvent<Float32Array>) => onFrames(event.data);
      this.source.connect(node);
      this.node = node;
    } catch {
      // vendor: older engines have only the deprecated processor, which runs
      // only while connected to the destination. It is connected through a
      // muted gain, with its output written as silence, so nothing of the
      // microphone (or of a stale buffer) ever reaches the speakers.
      const processor = context.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => {
        event.outputBuffer.getChannelData(0).fill(0);
        onFrames(event.inputBuffer.getChannelData(0));
      };
      const silence = context.createGain();
      silence.gain.value = 0;
      this.source.connect(processor);
      processor.connect(silence);
      silence.connect(context.destination);
      this.node = processor;
    }
    if (context.state === 'suspended') await context.resume().catch(() => undefined);
    return true;
  }

  stop(): void {
    this.opening += 1;
    this.stopped = true;
    this.reset();
    this.node?.disconnect();
    this.source?.disconnect();
    this.node = null;
    this.source = null;
    void this.context?.close().catch(() => undefined);
    this.context = null;
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    this.releaseSession?.();
    this.releaseSession = null;
  }

  private reset(): void {
    this.pending = [];
    this.pendingLength = 0;
    this.preRoll = [];
    this.utterance = [];
    this.loudRun = 0;
    this.quietRun = 0;
    this.loudFrames = 0;
    this.held = false;
    this.paused = false;
    this.speaking = false;
  }

  /** why: public so the detector can be fed without a microphone (recorder.test.ts). */
  ingest(frames: Float32Array, sampleRate: number): void {
    const resampled = resample(frames, sampleRate, TARGET_SAMPLE_RATE);
    this.pending.push(resampled);
    this.pendingLength += resampled.length;
    while (this.pendingLength >= FRAME_SAMPLES) {
      const all = concat(this.pending);
      const frame = all.subarray(0, FRAME_SAMPLES);
      const rest = all.subarray(FRAME_SAMPLES);
      this.pending = rest.length > 0 ? [new Float32Array(rest)] : [];
      this.pendingLength = rest.length;
      this.judge(new Float32Array(frame));
    }
  }

  private judge(frame: Float32Array): void {
    const level = rms(frame);
    this.options.onLevel?.(Math.min(1, level * 8));
    if (this.muted) return;

    // why: the floor follows the quiet, fast down and slow up, so a long
    // utterance does not teach the detector that talking is silence. A
    // frame already loud against it barely moves it: in manual mode
    // nothing stops the floor learning while a person talks before
    // pressing Talk, and it must not learn that their voice is the room.
    const threshold = Math.max(MIN_THRESHOLD, this.noiseFloor * 3) * (this.holding ? 2.5 : 1);
    const loud = level > threshold;
    if (!this.speaking) {
      const weight = level < this.noiseFloor ? 0.2 : loud ? 0.002 : 0.02;
      this.noiseFloor = this.noiseFloor * (1 - weight) + level * weight;
    }

    if (!this.speaking) {
      this.preRoll.push(frame);
      if (this.preRoll.length > PRE_ROLL_FRAMES) this.preRoll.shift();
      // why: in manual mode nothing starts on its own, but the pre-roll is kept
      // so the word already begun when the button was pressed is not lost.
      if (this.manual) return;
      this.loudRun = loud ? this.loudRun + 1 : 0;
      if (this.loudRun >= START_FRAMES) {
        this.speaking = true;
        this.quietRun = 0;
        this.loudFrames = this.loudRun;
        this.held = false;
        this.paused = false;
        this.utterance = [...this.preRoll];
        this.preRoll = [];
        this.options.onSpeechStart();
      }
      return;
    }

    this.utterance.push(frame);
    this.quietRun = loud ? 0 : this.quietRun + 1;
    if (loud) {
      this.loudFrames += 1;
      // why: speech after a hand-off means what was handed over is not the whole.
      this.paused = false;
    }
    if (!this.manual && !this.held && this.loudFrames >= HELD_FRAMES) {
      this.held = true;
      this.options.onSpeechHeld?.(encodeWav(concat(this.utterance)));
    }
    const durationMs = this.durationMs();
    if (this.manual) {
      if (this.quietRun >= SILENCE_FLOOR_FRAMES) this.close(durationMs, 'silence');
      else if (durationMs >= MAX_TAKE_MS) this.close(durationMs, 'length');
      return;
    }
    // why: this is the likely end, with the close still most of a second off.
    // Only an utterance with enough sound to ever be sent is handed over.
    if (
      !this.paused &&
      this.quietRun >= PAUSE_FRAMES &&
      this.loudFrames * FRAME_MS >= MIN_UTTERANCE_MS
    ) {
      this.paused = true;
      this.options.onSpeechPause?.(encodeWav(concat(this.utterance)));
    }
    if (this.quietRun >= END_FRAMES) this.close(durationMs, 'pause');
    else if (durationMs >= MAX_UTTERANCE_MS) this.close(durationMs, 'length');
  }

  private durationMs(): number {
    return this.utterance.length * FRAME_MS;
  }

  private close(durationMs: number, reason: SpeechEndReason): void {
    const frames = this.utterance;
    const spokenMs = this.loudFrames * FRAME_MS;
    const sameAsPause = this.paused;
    this.utterance = [];
    this.speaking = false;
    this.loudRun = 0;
    this.quietRun = 0;
    this.loudFrames = 0;
    this.held = false;
    this.paused = false;
    if (spokenMs >= MIN_UTTERANCE_MS) {
      this.options.onUtterance(encodeWav(concat(frames)), Math.round(durationMs), sameAsPause);
    }
    // why: last, because a listener may stop the recorder on it.
    this.options.onSpeechEnd?.(reason);
  }
}
