/**
 * When the app's signing keys begin, end and follow one another, with
 * nothing of the server in it. A key is good for ninety days. Two weeks
 * before the last one ends, the key to follow it is made and published;
 * it signs a day later, by when a service that read the key set earlier
 * has read it again. A key that has expired neither signs nor is
 * published.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const KEY_DAYS = 90;
/** The key to follow is made this long before the last one ends. */
export const RENEW_DAYS = 14;
/** A key made to follow another is published this long before it signs. */
export const PUBLISH_HOURS = 24;

export interface KeyTimes {
  kid: string;
  signsFrom: Date;
  expiresAt: Date;
}

const live = (key: KeyTimes, now: Date): boolean => key.expiresAt.getTime() > now.getTime();
const latestFirst = (a: KeyTimes, b: KeyTimes): number =>
  b.signsFrom.getTime() - a.signsFrom.getTime() || a.kid.localeCompare(b.kid);

/**
 * The key that signs now: the latest whose time has come. With none of
 * those, a key still waiting its day signs early rather than nothing
 * signing; null when every key has expired or there is none.
 */
export function signingKey<K extends KeyTimes>(keys: readonly K[], now: Date): K | null {
  const good = keys.filter((key) => live(key, now)).sort(latestFirst);
  return good.find((key) => key.signsFrom.getTime() <= now.getTime()) ?? good[0] ?? null;
}

/** What a rotation should make now: nothing, a key to follow the last, or one that signs at once. */
export function keyDue(keys: readonly KeyTimes[], now: Date): 'none' | 'successor' | 'first' {
  const good = keys.filter((key) => live(key, now));
  if (good.length === 0) return 'first';
  const lastEnds = Math.max(...good.map((key) => key.expiresAt.getTime()));
  return lastEnds - now.getTime() <= RENEW_DAYS * DAY_MS ? 'successor' : 'none';
}

/** When a key made now signs from and ends: at once, or after its day of being published. */
export function newKeyTimes(now: Date, atOnce: boolean): { signsFrom: Date; expiresAt: Date } {
  const signsFrom = atOnce ? now : new Date(now.getTime() + PUBLISH_HOURS * 60 * 60 * 1000);
  return { signsFrom, expiresAt: new Date(signsFrom.getTime() + KEY_DAYS * DAY_MS) };
}
