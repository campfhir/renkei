/**
 * "Needs you": the cards waiting on a person's decision (an agent's
 * go-ahead, a question, a suggested action), which live at the top of
 * Notifications. What the rest of the app says about them is here: how
 * many the bell counts, what the badge reads out, and the one line Home
 * gives them. Tested in needs-you.test.ts. The cards themselves are read
 * by waiting.ts: this module is words and counts only, so the nav can use it.
 */

/**
 * How many waiting cards are read for a count. The badge stops at "9+"
 * and Home at a handful of titles, so nothing is gained by reading more.
 */
export const NEEDS_YOU_READ = 10;

/** What the bell's dot counts: what is unread and what is waiting on the person, together. */
export function badgeCount(unread: number, needsYou: number): number {
  return Math.max(0, unread) + Math.max(0, needsYou);
}

/** The dot's number: capped, so the dot stays a dot. */
export function badgeText(count: number): string {
  return count > 9 ? '9+' : String(count);
}

/** What the dot says to a reader that cannot see it. */
export function badgeLabel(unread: number, needsYou: number): string {
  const parts: string[] = [];
  if (needsYou > 0) parts.push(`${needsYou} waiting for your OK`);
  if (unread > 0) parts.push(`${unread} unread notification${unread === 1 ? '' : 's'}`);
  return parts.join(', ');
}

/** Home's line for what is waiting: said in words, never as a list of where it came from. */
export function readyLine(count: number): string {
  if (count >= NEEDS_YOU_READ) return 'Several things are ready for your OK';
  return count === 1 ? '1 thing is ready for your OK' : `${count} things are ready for your OK`;
}
