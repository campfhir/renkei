/**
 * What people reported and rated, for administrators.
 *
 *   GET    ?kind=issue|rating   the newest, of one kind or both
 *   DELETE { ids }              remove reports: the row is gone
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isString } from '@renkei/guards';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { readJsonBody } from '@/lib/chat/route-support';
import { recordAuditEvent } from '@/lib/audit-events';
import { listReportViews } from '@/lib/reports/read';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest): Promise<Response> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const asked = new URL(request.url).searchParams.get('kind');
  const kind = asked === 'issue' || asked === 'rating' ? asked : undefined;
  return NextResponse.json({ reports: await listReportViews({ kind }) });
}

export async function DELETE(request: NextRequest): Promise<Response> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await readJsonBody(request);
  const ids = Array.isArray(body.ids)
    ? body.ids.filter((id): id is string => isString(id) && UUID.test(id))
    : [];
  if (ids.length === 0) {
    return NextResponse.json({ error: 'Name the reports to remove.' }, { status: 400 });
  }
  const removed = await getDataStore().reports.delete(ids);
  recordAuditEvent({
    actorSubject: access.subject,
    action: 'report.removed',
    details: { count: removed },
  });
  logger.info('{actor} removed {count} reports from the organization’s list', {
    component: 'api/admin/reports',
    ...who(access),
    count: removed,
  });
  return NextResponse.json({ removed });
}
