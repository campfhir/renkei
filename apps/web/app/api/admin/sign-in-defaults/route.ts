/**
 * The roles someone is given the first time they sign in, by the way
 * they came in (`signInDefaultRoles`, lib/roles.ts).
 *
 *   PUT { defaults: { [way]: roleId[] } } → { success: true }
 *
 * A way is `organization`, `password`, or a provider offered beside
 * them. Setting a default gives a role to people nobody has looked at,
 * so it is for whoever looks after both sign-in and roles, on a recent
 * sign-in; Administrator is never a default, and nobody sets or takes
 * off a role that holds more than they do.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isRecord, isString } from '@renkei/guards';
import { getOrgSettings, setOrgSettings } from '@renkei/settings';
import { administratorChanging, beyondOwn, refuse } from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { ADMINISTRATOR, ORGANIZATION_SIGN_IN, PASSWORD_SIGN_IN } from '@/lib/roles';
import { EXTERNAL_PROVIDERS } from '@/lib/sign-in/providers';

const WAYS: readonly string[] = [ORGANIZATION_SIGN_IN, PASSWORD_SIGN_IN, ...EXTERNAL_PROVIDERS];

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await administratorChanging('the roles a first sign-in is given');
  if (session instanceof NextResponse) return session;
  const body: unknown = await request.json().catch(() => null);
  const asked = isRecord(body) && isRecord(body.defaults) ? body.defaults : null;
  if (!asked) return refuse(400, 'defaults is required.');

  const roles = new Map((await getDataStore().roles.list()).map((role) => [role.id, role]));
  const defaults: Record<string, string[]> = {};
  for (const [way, roleIds] of Object.entries(asked)) {
    if (!WAYS.includes(way)) return refuse(400, 'There is no such way to sign in.');
    if (!Array.isArray(roleIds) || !roleIds.every(isString)) {
      return refuse(400, 'Each way takes a list of roles.');
    }
    if (!roleIds.every((id) => roles.has(id))) return refuse(400, 'There is no such role.');
    if (roleIds.some((id) => roles.get(id)?.builtin === ADMINISTRATOR)) {
      return refuse(400, 'Administrator is given to a person, never to everyone who signs in.');
    }
    if (roleIds.length > 0) defaults[way] = [...new Set(roleIds)];
  }

  const settings = await getOrgSettings();
  if (!settings.ok) return refuse(500, 'The settings could not be read. Nothing was saved.');
  const before = settings.val.signInDefaultRoles;
  // A way the body does not name stays as it is.
  const after: Record<string, string[]> = { ...before };
  for (const way of Object.keys(asked)) after[way] = defaults[way] ?? [];
  const touched = Object.keys(asked).flatMap((way) => {
    const was = before[way] ?? [];
    const now = after[way] ?? [];
    return [...was.filter((id) => !now.includes(id)), ...now.filter((id) => !was.includes(id))];
  });
  const beyond = beyondOwn(
    session,
    touched.flatMap((id) => roles.get(id)?.permissions ?? [])
  );
  if (beyond) return beyond;

  const stored = Object.fromEntries(Object.entries(after).filter(([, ids]) => ids.length > 0));
  const saved = await setOrgSettings({ signInDefaultRoles: stored });
  if (!saved.ok) {
    logger.error(
      '{actor} set the roles a first sign-in is given, but the setting could not be written; nothing was saved: {error}',
      {
        component: 'admin/sign-in',
        ...who(session),
        error: saved.err.message ?? saved.err.type,
      }
    );
    return refuse(500, 'That could not be saved.');
  }
  const named = Object.fromEntries(
    Object.entries(stored).map(([way, ids]) => [way, ids.map((id) => roles.get(id)?.name ?? id)])
  );
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'settings.updated',
    targetKind: 'settings',
    targetLabel: 'Roles for new people',
    details: { signInDefaultRoles: named },
  });
  logger.info('{actor} set the roles a first sign-in is given', {
    component: 'admin/sign-in',
    ...who(session),
    defaults: named,
  });
  return NextResponse.json({ success: true });
}
