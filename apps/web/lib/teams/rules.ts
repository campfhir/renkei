/**
 * The rules of a team of people that need no database: what a name may
 * be, and what a person's standing lets them do. Tested in rules.test.ts;
 * lib/teams/service.ts applies them.
 */

import { isUuid } from '@/lib/uuid';

export const TEAM_NAME_MAX_CHARS = 60;

/** Whether a team id from an address is one the database can be asked about. */
export function isTeamId(value: string): boolean {
  return isUuid(value);
}

/** A name as it is kept: its spaces single, its ends trimmed; null when nothing is left or it is too long. */
export function cleanTeamName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim();
  return name && name.length <= TEAM_NAME_MAX_CHARS ? name : null;
}

/** Where a person stands with a team. */
export interface Standing {
  /** Their place among its members, if they have one now. */
  status: 'invited' | 'active' | null;
  role: 'leader' | 'member' | null;
  /** An administrator: a leader of every team in all but name. */
  admin: boolean;
}

/** Leaders manage members and write the context; so does an administrator, listed or not. */
export function canManage(standing: Standing): boolean {
  return standing.admin || (standing.status === 'active' && standing.role === 'leader');
}

/** Members read the team, its people and its context; so does whoever manages it. */
export function canRead(standing: Standing): boolean {
  return standing.status === 'active' || canManage(standing);
}

/** Someone asked in sees its name and who asked, and answers. */
export function canAnswer(standing: Standing): boolean {
  return standing.status === 'invited';
}

/** A member may leave; someone asked may decline instead. */
export function canLeave(standing: Standing): boolean {
  return standing.status === 'active';
}
