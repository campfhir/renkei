/**
 * Disconnect the caller's own Power BI grant. Subject-scoped: the
 * session decides whose grant dies, never a parameter. Nothing is indexed
 * and nothing subscribed, so the grant row is the whole story. Microsoft
 * 365, Entra Developer and Fabric are not touched.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { getSessionFromRequest } from '@/lib/session';
import { recordAuditEvent } from '@/lib/audit-events';
import { invalidateToolCatalogCache } from '@/lib/mcp-tools/tool-catalog';
import { POWERBI } from '@renkei/provider-grants';
import { delegateGrants } from '@renkei/delegate-client';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }

  const [grantRow] = await getDataStore().providerGrants.listForSubject(session.subject, {
    provider: POWERBI,
  });
  if (!grantRow) {
    return NextResponse.json({ message: 'Nothing to disconnect' });
  }

  const deleted = await delegateGrants().delete({
    provider: POWERBI,
    accountId: grantRow.accountId,
  });
  if (!deleted.ok) {
    logger.error(
      '{actor} asked to disconnect Power BI, but the delegate did not delete the grant; it is still connected: {error}',
      {
        component: 'api/powerbi/grant',
        ...who(session),
        accountId: grantRow.accountId,
        error: deleted.err.message ?? deleted.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not disconnect' }, { status: 500 });
  }
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'connector.disconnected',
    targetKind: 'connector',
    targetLabel: POWERBI,
  });
  invalidateToolCatalogCache(session.subject);
  return NextResponse.json({ message: 'Power BI disconnected' });
}
