/**
 * When a person's next briefing is due: their two times of day, in their
 * time zone, on the days they chose. Pure; the clock is passed in.
 *
 * The wall-clock arithmetic is the token limits' (`@renkei/settings/zone-time`,
 * pure too), so a briefing and a limit's reset agree on what 07:30 in New
 * York means across a daylight-saving change.
 */

import { zonedParts, zonedTime } from '@renkei/settings/zone-time';

/** The part of a person's briefing preferences that says when (@renkei/user-prefs' BriefingPrefs). */
export interface BriefingTimes {
  enabled: boolean;
  morningAt: number;
  afternoonAt: number;
  weekdaysOnly: boolean;
  timeZone: string | null;
}

/** A week of days always holds the next one, weekends skipped or not. */
const DAYS_AHEAD = 8;

/**
 * The first of the person's times after `now`, or null when they have
 * their briefing turned off. `fallbackZone` stands in until a browser of
 * theirs has said where they are. Computed from now, never from a missed
 * slot: a worker down over a weekend writes one briefing on Monday.
 */
export function nextBriefingAt(times: BriefingTimes, now: Date, fallbackZone: string): Date | null {
  if (!times.enabled) return null;
  const zone = times.timeZone ?? fallbackZone;
  const today = zonedParts(now, zone);
  const slots = [...new Set([times.morningAt, times.afternoonAt])].sort((a, b) => a - b);
  for (let ahead = 0; ahead < DAYS_AHEAD; ahead += 1) {
    // The calendar day `ahead` days on, by UTC arithmetic on the date alone.
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + ahead));
    const weekday = date.getUTCDay();
    if (times.weekdaysOnly && (weekday === 0 || weekday === 6)) continue;
    for (const slot of slots) {
      const at = zonedTime(
        zone,
        date.getUTCFullYear(),
        date.getUTCMonth() + 1,
        date.getUTCDate(),
        Math.floor(slot / 60),
        slot % 60
      );
      if (at.getTime() > now.getTime()) return at;
    }
  }
  return null;
}

/** How far back a first briefing looks, and the furthest any briefing does. */
const FIRST_LOOK_HOURS = 24;
const LONGEST_LOOK_HOURS = 72;

/**
 * The instant a briefing reads from: the last one written, but never more
 * than three days back (a Monday briefing covers the weekend, a month away
 * does not become one enormous read), and a day back for a first one.
 */
export function briefingSince(lastGeneratedAt: Date | null, now: Date): Date {
  const hours = (count: number) => new Date(now.getTime() - count * 60 * 60_000);
  if (!lastGeneratedAt) return hours(FIRST_LOOK_HOURS);
  const floor = hours(LONGEST_LOOK_HOURS);
  return lastGeneratedAt.getTime() < floor.getTime() ? floor : lastGeneratedAt;
}
