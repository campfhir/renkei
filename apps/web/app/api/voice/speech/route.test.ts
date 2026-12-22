/**
 * Which voice the speech route asks the vendor for: the one named, an HD
 * voice's colon and all, and never the organization's default in place of
 * a voice that was named.
 */

jest.mock('@/lib/session', () => ({
  getSessionFromRequest: jest.fn(async () => ({ subject: 'ada@example.com', roles: [] })),
}));
jest.mock('@/lib/voice/usage', () => ({
  encodedDurationMs: () => 0,
  recordVoiceUsage: jest.fn(async () => undefined),
}));
jest.mock('@/lib/voice/config', () => ({
  listVoicesCached: jest.fn(),
  resolveVoiceProvider: jest.fn(),
}));

import { NextRequest } from 'next/server';
import { POST } from './route';

const config = jest.requireMock<{ listVoicesCached: jest.Mock; resolveVoiceProvider: jest.Mock }>(
  '@/lib/voice/config'
);

const HD = 'en-US-Adam:DragonHDLatestNeural';
const DEFAULT = 'en-US-BrianMultilingualNeural';
const voice = (id: string) => ({
  id,
  name: id,
  locale: 'en-US',
  gender: 'male',
  description: null,
  multilingual: true,
});
const synthesize = jest.fn();

beforeEach(() => {
  synthesize.mockReset();
  synthesize.mockImplementation(async () => ({
    ok: true,
    val: { contentType: 'audio/pcm', body: new Response('x').body },
  }));
  config.listVoicesCached.mockResolvedValue({ ok: true, val: [voice(DEFAULT), voice(HD)] });
  config.resolveVoiceProvider.mockResolvedValue({
    config: { defaultVoice: DEFAULT, defaultLocale: 'en-US' },
    provider: { kind: 'azure-speech', synthesize },
  });
});

const say = (named: unknown) =>
  POST(
    new NextRequest('http://localhost/api/voice/speech', {
      method: 'POST',
      body: JSON.stringify({ text: 'Hello', voice: named, rate: 1, locale: 'en-US' }),
    })
  );

it('speaks in the HD voice that was asked for', async () => {
  expect((await say(HD)).status).toBe(200);
  expect(synthesize).toHaveBeenCalledWith(expect.objectContaining({ voice: HD }));
});

it('speaks in the default when no voice is named', async () => {
  expect((await say(null)).status).toBe(200);
  expect(synthesize).toHaveBeenCalledWith(expect.objectContaining({ voice: null }));
});

it('refuses what cannot be a voice rather than speaking in the default', async () => {
  expect((await say('<voice>')).status).toBe(400);
  expect(synthesize).not.toHaveBeenCalled();
});
