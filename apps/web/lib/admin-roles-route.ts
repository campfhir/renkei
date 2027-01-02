/**
 * What the routes that change roles share (app/api/admin/roles,
 * app/api/admin/access/[subject]): who may, on how fresh a sign-in, and
 * how a refusal reads.
 */

import { NextResponse } from 'next/server';
import { requirePermissions, signedInRecently } from '@/lib/access';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import type { RoleProblem } from '@/lib/roles';
import type { Session } from '@/lib/session';

export const refuse = (status: number, error: string, code?: string) =>
  NextResponse.json(code ? { error, code } : { error }, { status });

/** The administrator making a change, or the refusal to send instead. */
export async function administratorChanging(what: string): Promise<Session | NextResponse> {
  const session = await requirePermissions(['organization.manage']);
  if (!session) return refuse(401, 'Unauthorized');
  if (signedInRecently(session)) return session;
  logger.warn(
    '{actor} tried to change {what} on a sign-in older than 15 minutes; refused, nothing was changed',
    { component: 'admin/roles', ...who(session), what }
  );
  return refuse(
    403,
    'Changing roles needs a recent sign-in. Sign out, sign in again and retry.',
    'reauthentication_required'
  );
}

/** How each reason a role could not be saved or removed is answered. */
export const ROLE_PROBLEMS: Record<RoleProblem, [number, string]> = {
  name: [400, 'A role needs a name of up to 60 characters.'],
  permissions: [400, 'permissions must be a list of the permissions there are.'],
  taken: [409, 'Another role has that name.'],
  fixed: [400, 'This role cannot be changed.'],
  missing: [404, 'There is no such role.'],
  used: [409, 'Connectors are restricted to this role. Take them off it first.'],
};
