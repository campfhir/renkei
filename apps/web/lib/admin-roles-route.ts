/**
 * What the routes that change roles share (app/api/admin/roles,
 * app/api/admin/access/[subject]): who may, on how fresh a sign-in, and
 * how a refusal reads.
 */

import { NextResponse } from 'next/server';
import { requirePermissions, signedInRecently } from '@/lib/access';
import { who } from '@/lib/log-actor';
import { EVERYTHING } from '@/lib/permissions';
import { logger } from '@/lib/logger';
import type { RoleProblem } from '@/lib/roles';
import type { Session } from '@/lib/session';

export const refuse = (status: number, error: string, code?: string) =>
  NextResponse.json(code ? { error, code } : { error }, { status });

/** The administrator making a change, or the refusal to send instead. */
export async function administratorChanging(what: string): Promise<Session | NextResponse> {
  const session = await requirePermissions(['organization.people']);
  if (!session) return refuse(401, 'Unauthorized');
  if (signedInRecently(session)) return session;
  logger.warn(
    '{actor} tried to change {what} on a sign-in older than 15 minutes; refused, nothing was changed',
    { component: 'admin/roles', ...who(session), what }
  );
  return refuse(
    403,
    'Changing roles needs a recent sign-in. Sign in again and retry.',
    'reauthentication_required'
  );
}

/**
 * Nobody gives, changes or takes back what they do not hold themselves:
 * someone who looks after people and roles cannot make an administrator,
 * or unmake one. The refusal to send, or null when all of it is theirs.
 */
export function beyondOwn(session: Session, permissions: readonly string[]): NextResponse | null {
  const held = session.permissions;
  if (held.includes(EVERYTHING) || permissions.every((one) => held.includes(one))) return null;
  return refuse(403, 'You can only give or take what you hold yourself.');
}

/** The refusal for taking Administrator from the last person who can use it. */
export const LAST_ADMINISTRATOR = 'This is the last administrator. Make another first.';

/** How each reason a role could not be saved or removed is answered. */
export const ROLE_PROBLEMS: Record<RoleProblem, [number, string]> = {
  name: [400, 'A role needs a name of up to 60 characters.'],
  permissions: [400, 'permissions must be a list of the permissions there are.'],
  taken: [409, 'Another role has that name.'],
  fixed: [400, 'This role cannot be changed.'],
  missing: [404, 'There is no such role.'],
  used: [409, 'Connectors are restricted to this role. Take them off it first.'],
};
