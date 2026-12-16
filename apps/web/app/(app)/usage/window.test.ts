import { safeTimeZone } from './window';

describe('safeTimeZone', () => {
  it('accepts a real IANA zone', () => {
    expect(safeTimeZone('America/New_York')).toBe('America/New_York');
  });

  it('falls back to UTC for anything Postgres would reject', () => {
    // vendor: an unknown zone raises in Postgres, which would turn a bad
    // browser value into a failed page rather than a slightly wrong one.
    expect(safeTimeZone('Mars/Olympus_Mons')).toBe('UTC');
    expect(safeTimeZone('')).toBe('UTC');
    expect(safeTimeZone(undefined)).toBe('UTC');
  });
});
