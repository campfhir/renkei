/**
 * The speech queue under a person trying voices one after another: the
 * sample asked for last is the one that plays, in the voice it was asked
 * in, even when the one before it had not begun to sound. And a pause that
 * holds until the person resumes. The audio clock is a stand-in; what is
 * held is which pieces reach it and whether it runs.
 */

import type { SpeechRequest } from './client';

const synthesizeStream = jest.fn();
const synthesize = jest.fn();
jest.mock('./client', () => ({
  voiceClient: {
    synthesizeStream: (...args: unknown[]) => synthesizeStream(...args),
    synthesize: (...args: unknown[]) => synthesize(...args),
  },
}));
jest.mock('@/lib/client-logger', () => ({ clientLogger: { warn: jest.fn(), error: jest.fn() } }));

import { SpeechQueue } from './speech-queue';

const started: number[] = [];
/** Whether the audio clock is running: sound comes out only while it is. */
let running = false;

class FakeNode {
  gain = { setValueAtTime: () => undefined, linearRampToValueAtTime: () => undefined };
  buffer: { first: number } | null = null;
  fftSize = 0;
  connect() {}
  disconnect() {}
  stop() {}
  start() {
    if (this.buffer) started.push(this.buffer.first);
  }
}

class FakeContext {
  sampleRate = 24_000;
  currentTime = 0;
  destination = new FakeNode();
  createGain = () => new FakeNode();
  createAnalyser = () => new FakeNode();
  createBufferSource = () => new FakeNode();
  createBuffer = () => {
    const buffer = {
      first: 0,
      copyToChannel: (samples: Float32Array) => {
        buffer.first = Math.round(samples[0] * 10) / 10;
      },
    };
    return buffer;
  };
  resume = async () => {
    running = true;
  };
  suspend = async () => {
    running = false;
  };
  decodeAudioData = async () => ({
    first: 0.7,
    sampleRate: 24_000,
    getChannelData: () => new Float32Array(4_800).fill(0.7),
  });
  close = async () => undefined;
}

class FakeAudio {
  paused = true;
  play = async () => undefined;
  pause() {}
  removeAttribute() {}
  load() {}
}

beforeAll(() => {
  Object.assign(globalThis, { AudioContext: FakeContext, Audio: FakeAudio });
});
beforeEach(() => {
  started.length = 0;
  running = false;
  synthesizeStream.mockReset();
});

/** A fifth of a second at one level, so a piece is known by its samples. */
function spoken(level: number): ReadableStream<Uint8Array> {
  const samples = new Int16Array(4_800).fill(Math.round(level * 32_767));
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(samples.buffer));
      controller.close();
    },
  });
}

function say(queue: SpeechQueue, voice: string): void {
  queue.configure({ voice, rate: 1, locale: 'en-US' });
  queue.begin('preview');
  queue.enqueue('Hello there.');
  queue.finish();
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

it('plays the voice pressed last when the one before had not answered yet', async () => {
  synthesizeStream.mockImplementation((request: SpeechRequest, signal: AbortSignal) =>
    request.voice === 'slow'
      ? new Promise((resolve) =>
          signal.addEventListener('abort', () => resolve({ data: null, error: null }))
        )
      : Promise.resolve({ data: spoken(0.5), error: null })
  );
  const queue = new SpeechQueue(() => undefined);
  say(queue, 'slow');
  await settle();
  say(queue, 'en-US-Adam:DragonHDLatestNeural');
  await settle();
  expect(synthesizeStream.mock.calls.map(([request]) => request.voice)).toEqual([
    'slow',
    'en-US-Adam:DragonHDLatestNeural',
  ]);
  expect(started.length).toBeGreaterThan(0);
  expect(new Set(started)).toEqual(new Set([0.5]));
  expect(queue.state).toBe('speaking');
});

it('stays paused when the next sentence arrives or the menu is opened, and resumes on asking', async () => {
  synthesizeStream.mockResolvedValue({ data: spoken(0.5), error: null });
  let arrive: (answer: unknown) => void = () => undefined;
  synthesize.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
  const queue = new SpeechQueue(() => undefined);
  queue.prime();
  queue.begin('reply');
  queue.enqueue('The first sentence.');
  queue.enqueue('The second sentence.');
  queue.finish();
  await settle();
  expect(queue.state).toBe('speaking');

  queue.pause();
  expect(running).toBe(false);
  arrive({ data: new Blob(['mp3']), error: null });
  await settle();
  // Placed on the clock for later, which is still held.
  expect(started).toContain(0.7);
  expect(running).toBe(false);
  queue.prime();
  expect(running).toBe(false);
  expect(queue.state).toBe('paused');

  queue.resume();
  expect(running).toBe(true);
  expect(queue.state).toBe('speaking');
});

it('a new reply asked for while paused is heard', async () => {
  synthesizeStream.mockImplementation(async () => ({ data: spoken(0.5), error: null }));
  const queue = new SpeechQueue(() => undefined);
  say(queue, 'ava');
  await settle();
  queue.pause();
  queue.prime();
  say(queue, 'ava');
  await settle();
  expect(running).toBe(true);
  expect(queue.state).toBe('speaking');
});
