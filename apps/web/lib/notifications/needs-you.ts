/**
 * invariant: "Needs you" is the cards waiting on a person's decision (an
 * agent's go-ahead, a question, a suggested action), which live at the top of
 * Notifications.
 *
 * why: this module is words and counts only, so the nav can use it; the cards
 * themselves are read by waiting.ts. Tested in needs-you.test.ts.
 */

/**
 * why: the badge stops at "9+" and Home at a handful of titles, so nothing is
 * gained by reading more waiting cards than this for a count.
 */
export const NEEDS_YOU_READ = 10;

/** invariant: the bell's dot counts what is unread and what is waiting on the person, together. */
export function badgeCount(unread: number, needsYou: number): number {
  return Math.max(0, unread) + Math.max(0, needsYou);
}

/** why: capped, so the dot stays a dot. */
export function badgeText(count: number): string {
  return count > 9 ? '9+' : String(count);
}

export function badgeLabel(unread: number, needsYou: number): string {
  const parts: string[] = [];
  if (needsYou > 0) parts.push(`${needsYou} waiting for your OK`);
  if (unread > 0) parts.push(`${unread} unread notification${unread === 1 ? '' : 's'}`);
  return parts.join(', ');
}

/** invariant: said in words, never as a list of where it came from. */
export function readyLine(count: number): string {
  if (count >= NEEDS_YOU_READ) return 'Several things are ready for your OK';
  return count === 1 ? '1 thing is ready for your OK' : `${count} things are ready for your OK`;
}
