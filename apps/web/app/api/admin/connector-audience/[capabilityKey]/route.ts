/**
 * One connector's audience: the roles a person must hold (any one of
 * them) to be offered it. An empty list is everyone.
 *
 * Keyed by capability key, not config key, because that is what the gate
 * reads — SharePoint can be scoped without scoping mail, which shares its
 * Entra app — and mounted outside /connectors/<configKey>/ so the two
 * namespaces cannot collide ('jira' the capability vs 'atlassian' the
 * config). The write is lib/connectors/audience-admin.ts's, which a
 * role's page shares.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getOrgSettings } from '@renkei/settings';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import {
  AUDIENCE_PROBLEMS,
  knownConnector,
  setConnectorRoles,
} from '@/lib/connectors/audience-admin';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ capabilityKey: string }> }
): Promise<NextResponse> {
  const { capabilityKey } = await params;
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await knownConnector(capabilityKey))) {
    return NextResponse.json({ error: 'Unknown connector' }, { status: 404 });
  }
  const settings = await getOrgSettings();
  if (!settings.ok) {
    logger.error(
      '{actor} opened the audience of the {capabilityKey} connector, but the org settings could not be read; the page got a 500: {error}',
      {
        component: 'api/admin/connector-audience',
        ...who(session),
        capabilityKey,
        error: settings.err.message ?? settings.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not read org settings' }, { status: 500 });
  }
  return NextResponse.json({ roleIds: settings.val.connectorAudiences[capabilityKey] ?? [] });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ capabilityKey: string }> }
): Promise<NextResponse> {
  const { capabilityKey } = await params;
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: 'JSON body required' }, { status: 400 });
  }
  const submitted = 'roleIds' in body ? body.roleIds : undefined;
  if (!Array.isArray(submitted) || !submitted.every((value) => typeof value === 'string')) {
    return NextResponse.json({ error: 'roleIds must be a list of role ids' }, { status: 400 });
  }
  const saved = await setConnectorRoles(session, capabilityKey, { roleIds: submitted });
  if (!saved.ok) {
    const [status, error] = AUDIENCE_PROBLEMS[saved.problem];
    return NextResponse.json({ error }, { status });
  }
  return NextResponse.json({ roleIds: saved.roleIds });
}
