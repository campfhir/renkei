import { keyDue, newKeyTimes, signingKey, type KeyTimes } from './rotation';

const at = (day: number, hour = 0) => new Date(Date.UTC(2030, 0, 1 + day, hour));
const key = (kid: string, from: number, until: number): KeyTimes => ({
  kid,
  signsFrom: at(from),
  expiresAt: at(until),
});

describe('which key signs', () => {
  it('the latest whose time has come', () => {
    const keys = [key('old', 0, 90), key('new', 77, 167)];
    expect(signingKey(keys, at(76))?.kid).toBe('old');
    expect(signingKey(keys, at(77))?.kid).toBe('new');
  });

  it('never an expired one, and none when all have expired', () => {
    expect(signingKey([key('old', 0, 90)], at(90))).toBeNull();
    expect(signingKey([], at(0))).toBeNull();
  });

  it('a key still waiting its day signs early when nothing else can', () => {
    expect(signingKey([key('old', 0, 90), key('next', 91, 181)], at(90, 12))?.kid).toBe('next');
  });
});

describe('when a key is made', () => {
  it('the first at once, when there is none or all have expired', () => {
    expect(keyDue([], at(0))).toBe('first');
    expect(keyDue([key('old', 0, 90)], at(90))).toBe('first');
  });

  it('the one to follow two weeks before the last ends, and only one', () => {
    const old = key('old', 0, 90);
    expect(keyDue([old], at(75))).toBe('none');
    expect(keyDue([old], at(76))).toBe('successor');
    expect(keyDue([old, key('new', 77, 167)], at(76, 1))).toBe('none');
  });

  it('a first key signs at once for ninety days; a following one after a day published', () => {
    expect(newKeyTimes(at(0), true)).toEqual({ signsFrom: at(0), expiresAt: at(90) });
    expect(newKeyTimes(at(76), false)).toEqual({ signsFrom: at(77), expiresAt: at(167) });
  });
});
