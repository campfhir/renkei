import { LOST_KEY_SIGN_IN_MS, lostKeySignInHref, recoveryKeyFile, signedInWithin } from './shared';

const KEY = 'abcd-efgh-ijkl-mnop';

describe('the recovery key as a file', () => {
  it('holds the key on a line of its own, whose it is and the day it was saved', () => {
    const file = recoveryKeyFile({ key: KEY, account: 'ada@example.com', savedOn: '2026-06-01' });
    expect(file.name).toBe('renkei-recovery-key-2026-06-01.txt');
    expect(file.text.split('\n')).toEqual(
      expect.arrayContaining([KEY, 'Account: ada@example.com', 'Saved: 2026-06-01'])
    );
  });

  it('leaves the account line out when nobody is named', () => {
    const file = recoveryKeyFile({ key: KEY, account: null, savedOn: '2026-06-01' });
    expect(file.text).not.toContain('Account:');
  });
});

describe('a recent sign-in', () => {
  const now = Date.parse('2026-06-01T12:00:00.000Z');

  it('is one no older than the window', () => {
    expect(signedInWithin(new Date(now - 60_000), now, LOST_KEY_SIGN_IN_MS)).toBe(true);
    expect(signedInWithin(new Date(now - LOST_KEY_SIGN_IN_MS - 1), now, LOST_KEY_SIGN_IN_MS)).toBe(
      false
    );
  });

  it('is never a session with no start', () => {
    expect(signedInWithin(undefined, now, LOST_KEY_SIGN_IN_MS)).toBe(false);
  });

  it('is asked for with the provider told to ask again, coming back to the lost-key step', () => {
    const url = new URL(lostKeySignInHref(), 'http://localhost');
    expect(url.pathname).toBe('/api/auth/oidc/login');
    expect(url.searchParams.get('fresh')).toBe('1');
    expect(url.searchParams.get('redirect')).toBe('/?lost-key=1');
  });
});
