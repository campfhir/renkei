/**
 * The org's voice list as people ask for it: one listing shared by everyone
 * asking at once, and past its hour the old list at once, renewed behind.
 */

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }));

import { parseVoiceConfig, type VoiceInfo, type VoiceProvider } from '@renkei/voice';
import { invalidateVoicesCache, listVoicesCached } from './config';

const config = parseVoiceConfig({ region: 'eastus' }, { apiKey: 'key' });
if (!config) throw new Error('The test configuration did not parse');

const voice = (id: string): VoiceInfo => ({
  id,
  name: id,
  locale: 'en-US',
  gender: null,
  description: null,
  multilingual: false,
});
const listVoices = jest.fn<ReturnType<VoiceProvider['listVoices']>, []>();
const provider: VoiceProvider = {
  kind: 'azure-speech',
  listVoices,
  synthesize: jest.fn(),
  transcribe: jest.fn(),
};
const ask = async () => {
  const result = await listVoicesCached({ config, provider });
  return result.ok ? result.val.map((entry) => entry.id) : result.error.message;
};

beforeEach(() => {
  invalidateVoicesCache();
  listVoices.mockReset();
});
afterEach(() => jest.restoreAllMocks());

it('asks the vendor once for everyone asking at the same time', async () => {
  listVoices.mockResolvedValue({ ok: true, val: [voice('ava')] });
  expect(await Promise.all([ask(), ask()])).toEqual([['ava'], ['ava']]);
  expect(listVoices).toHaveBeenCalledTimes(1);
});

it('hands over the old list past its hour, and the new one after', async () => {
  listVoices.mockResolvedValueOnce({ ok: true, val: [voice('old')] });
  await ask();
  const later = Date.now() + 61 * 60_000;
  jest.spyOn(Date, 'now').mockReturnValue(later);
  listVoices.mockResolvedValueOnce({ ok: true, val: [voice('new')] });
  expect(await ask()).toEqual(['old']);
  await new Promise((resolve) => setImmediate(resolve));
  expect(await ask()).toEqual(['new']);
});

it('does not remember a failure as no voices', async () => {
  listVoices.mockResolvedValueOnce({ ok: false, error: { kind: 'network', message: 'down' } });
  expect(await ask()).toBe('down');
  listVoices.mockResolvedValueOnce({ ok: true, val: [voice('ava')] });
  expect(await ask()).toEqual(['ava']);
});
