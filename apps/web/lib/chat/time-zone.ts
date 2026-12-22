/**
 * The person's timezone as their browser reported it with a prompt
 * (client.ts). Only a zone Intl itself recognizes is kept: the value goes
 * into the system prompt verbatim, so anything else — a typo, a payload
 * someone crafted — is dropped rather than repeated to the model.
 */

import { isValidTimezone, resolveTime } from '@renkei/agents';
import { getAccountPrefs } from '@renkei/user-prefs';

/** The longest IANA zone name is ~32 characters; this leaves headroom. */
const MAX_LENGTH = 64;

export function timeZoneOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const zone = value.trim();
  if (!zone || zone.length > MAX_LENGTH || !isValidTimezone(zone)) return null;
  return zone;
}

/** The clock a turn goes by, and where the person is. */
export interface TurnZones {
  /** The zone they chose in Preferences, else what their browser said. */
  timeZone: string | null;
  /** What their browser said, whatever they chose: they may be travelling. */
  seenTimeZone: string | null;
}

export async function turnZones(subject: string, fromBrowser: unknown): Promise<TurnZones> {
  const seenTimeZone = timeZoneOf(fromBrowser);
  const chosen = (await getAccountPrefs(subject, { fresh: true })).timeZone;
  return { timeZone: chosen ?? seenTimeZone, seenTimeZone };
}

/** The time where the person is, for a helper's prompt; nothing when their zone is not known. */
export function localNow(timeZone: string | null | undefined): string {
  if (!timeZone) return '';
  const local = resolveTime({ timezone: timeZone });
  return local.ok
    ? ` For the person it is ${local.value.local} in ${timeZone}: read "today" and the like there.`
    : '';
}
