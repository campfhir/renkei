import { randomUUID } from 'node:crypto';
import { useTestDataStore } from '@renkei/db/testing';
import {
  getPersonTimeZone,
  getZonedBriefingPrefs,
  parseAccountPatch,
  parseAccountPrefs,
  patchAccountPrefs,
  patchBriefingPrefs,
} from './index';

describe('the time zone a person chose', () => {
  it('is none until they choose, or when what is stored is no zone', () => {
    expect(parseAccountPrefs(null)).toEqual({ timeZone: null });
    expect(parseAccountPrefs({ timeZone: 'Mars/Olympus' })).toEqual({ timeZone: null });
    expect(parseAccountPrefs({ timeZone: 'Asia/Tokyo' })).toEqual({ timeZone: 'Asia/Tokyo' });
  });

  it('is saved, cleared, and refused when nobody knows it', () => {
    expect(parseAccountPatch({ timeZone: 'Asia/Tokyo' })).toEqual({
      ok: true,
      patch: { timeZone: 'Asia/Tokyo' },
    });
    expect(parseAccountPatch({ timeZone: null })).toEqual({ ok: true, patch: { timeZone: null } });
    expect(parseAccountPatch({ timeZone: 'Mars/Olympus' }).ok).toBe(false);
    expect(parseAccountPatch({ zone: 'UTC' }).ok).toBe(false);
  });

  describe('beside what their browser said', () => {
    useTestDataStore();

    it('goes first, and the browser’s is back once it is cleared', async () => {
      const subject = `zoned-${randomUUID().slice(0, 8)}`;
      expect(await getPersonTimeZone(subject)).toBeNull();

      await patchBriefingPrefs(subject, { timeZone: 'America/New_York' });
      expect(await getPersonTimeZone(subject)).toBe('America/New_York');

      await patchAccountPrefs(subject, { timeZone: 'Asia/Tokyo' });
      expect((await getZonedBriefingPrefs(subject)).timeZone).toBe('Asia/Tokyo');

      await patchAccountPrefs(subject, { timeZone: null });
      expect(await getPersonTimeZone(subject)).toBe('America/New_York');
    });
  });
});
