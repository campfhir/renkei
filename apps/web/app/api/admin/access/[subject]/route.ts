/**
 * What one person may do: the roles and areas an administrator gives
 * them in Renkei, whichever way they sign in (lib/person-access.ts).
 *
 *   PUT { roles: string[], areas: string[] | null } → { roles, areas } as their sessions now have them
 *
 * `areas: null` is every part of the app. Administrator-only, on a recent
 * sign-in, and never on oneself: a role is given by someone else. The
 * sessions the person holds change with it.
 */

import { NextRequest, NextResponse } from 'next/server';
import { recordOrNull } from '@renkei/guards';
import { checkAccess, ROLE_OPERATOR, ROLE_USER } from '@/lib/access';
import { GIVEN_AREAS } from '@/lib/areas';
import { recordAuditEvent } from '@/lib/audit-events';
import { who, whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { givePersonAccess } from '@/lib/person-access';
import { SUPER_ADMIN_SUBJECT } from '@/lib/super-admin';

const RECENT_SIGN_IN_MS = 15 * 60 * 1000;
const GIVEN_ROLES: readonly string[] = [ROLE_USER, ROLE_OPERATOR];

/** The named ones among `allowed`, each once, or null when the value is not a list of them. */
function chosen(value: unknown, allowed: readonly string[]): string[] | null {
  if (!Array.isArray(value)) return null;
  if (!value.every((item) => typeof item === 'string' && allowed.includes(item))) return null;
  return allowed.filter((item) => value.includes(item));
}

const refuse = (status: number, error: string, code?: string) =>
  NextResponse.json(code ? { error, code } : { error }, { status });

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ subject: string }> }
): Promise<NextResponse> {
  const subject = decodeURIComponent((await params).subject);
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return refuse(401, 'Unauthorized');
  if (session.subject === subject) {
    return refuse(400, 'Your own roles are given by another administrator.');
  }
  if (subject === SUPER_ADMIN_SUBJECT) return refuse(400, 'The super admin is given nothing.');
  if (!session.createdAt || Date.now() - session.createdAt.getTime() > RECENT_SIGN_IN_MS) {
    logger.warn(
      '{actor} tried to change what a person may do on a sign-in older than 15 minutes; refused, nothing was changed',
      { component: 'admin/access', ...who(session) }
    );
    return refuse(
      403,
      'Changing what a person may do needs a recent sign-in. Sign out, sign in again and retry.',
      'reauthentication_required'
    );
  }

  const body = recordOrNull(await request.json().catch(() => null));
  const roles = chosen(body?.roles, GIVEN_ROLES);
  const areas = body?.areas === null ? null : chosen(body?.areas, GIVEN_AREAS);
  if (!body || !roles || (body.areas !== null && !areas)) {
    return refuse(400, 'roles and areas must be lists of the roles and areas there are.');
  }

  const owner = await whoIs(subject);
  const person = {
    ownerSubject: owner.subject,
    ownerName: owner.user,
    ownerEmail: owner.email,
    owner: owner.actor,
  };
  try {
    const access = await givePersonAccess({
      subject,
      roles,
      areas,
      by: session.subject,
      at: new Date(),
    });
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'access.changed',
      targetKind: 'person',
      targetLabel: subject,
      details: { subject, roles, areas },
    });
    logger.info('{actor} gave {owner} the roles {roles} and the areas {areaList}', {
      component: 'admin/access',
      ...who(session),
      ...person,
      roles,
      areaList: areas ?? 'all',
    });
    return NextResponse.json(access);
  } catch (error) {
    logger.error('{actor} could not change what {owner} may do; nothing was changed: {error}', {
      component: 'admin/access',
      ...who(session),
      ...person,
      error: error instanceof Error ? error.message : String(error),
    });
    return refuse(500, 'Could not save');
  }
}
