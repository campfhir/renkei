/**
 * One connector put on a role, or taken off it, from the role's page:
 * the role joins or leaves the roles the connector is for
 * (lib/connectors/audience-admin.ts). A connector left with no role is
 * for everyone again.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isString, recordOrNull } from '@renkei/guards';
import { administratorChanging, refuse } from '@/lib/admin-roles-route';
import { AUDIENCE_PROBLEMS, setConnectorRoles } from '@/lib/connectors/audience-admin';

type Params = { params: Promise<{ roleId: string }> };

export async function PUT(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { roleId } = await params;
  const session = await administratorChanging('which connectors a role is offered');
  if (session instanceof NextResponse) return session;
  const body = recordOrNull(await request.json().catch(() => null));
  if (!body || !isString(body.capabilityKey) || typeof body.offered !== 'boolean') {
    return refuse(400, 'capabilityKey and offered are required.');
  }
  if (!(await getDataStore().roles.get(roleId))) return refuse(404, 'There is no such role.');
  const saved = await setConnectorRoles(session, body.capabilityKey, {
    roleId,
    offered: body.offered,
  });
  if (!saved.ok) return refuse(...AUDIENCE_PROBLEMS[saved.problem]);
  return NextResponse.json({ capabilityKey: body.capabilityKey, roleIds: saved.roleIds });
}
