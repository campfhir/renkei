/**
 * A role's token limits, from the role's page: the most its holders may
 * spend in a week and in a month, each null for none. A person's limit
 * is the highest any of their roles sets, and the organization's where
 * none does (@renkei/settings' token-limits.ts).
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { recordOrNull } from '@renkei/guards';
import { administratorChanging, refuse } from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { isUuid } from '@/lib/uuid';

type Params = { params: Promise<{ roleId: string }> };

const MAX_TOKENS = 1_000_000_000_000;

/** A limit as sent: null for none, else a whole number of tokens above zero. */
function limitOf(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_TOKENS
    ? value
    : undefined;
}

export async function PUT(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { roleId } = await params;
  const session = await administratorChanging('a role’s token limits');
  if (session instanceof NextResponse) return session;
  const body = recordOrNull(await request.json().catch(() => null));
  const weekly = limitOf(body?.weekly);
  const monthly = limitOf(body?.monthly);
  if (weekly === undefined || monthly === undefined) {
    return refuse(400, 'A limit is a number of tokens above zero, or none.');
  }
  if (weekly !== null && monthly !== null && monthly < weekly) {
    return refuse(400, 'The monthly limit must be at least the weekly limit.');
  }
  const store = getDataStore().roles;
  const role = isUuid(roleId) ? await store.get(roleId) : null;
  if (!role) return refuse(404, 'There is no such role.');
  const limits = { weekly, monthly };
  await store.setTokenLimits({ id: roleId, limits, by: session.subject, at: new Date() });
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'token_limits.updated',
    targetKind: 'role',
    targetLabel: role.name,
    details: { role: roleId, weekly, monthly },
  });
  logger.info(
    '{actor} set the token limits of the role "{role}": {weekly} a week, {monthly} a month',
    {
      component: 'admin/roles',
      ...who(session),
      role: role.name,
      roleId,
      weekly: weekly ?? 'no limit',
      monthly: monthly ?? 'no limit',
    }
  );
  return NextResponse.json({ limits });
}
