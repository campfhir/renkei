/**
 * why: every enabled share is listed, because discovery is not the gate in
 * this model; credentials are.
 */

import { NextRequest, NextResponse } from 'next/server';
import { listSharesWithConnection } from '@renkei/connector-fileshares';
import { getSessionFromRequest } from '@/lib/session';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const shares = await listSharesWithConnection(session.subject);
  if (!shares.ok) {
    logger.error(
      '{actor} opened the file shares, but they could not be read; the list was not shown: {error}',
      {
        component: 'api/fileshares',
        ...who(session),
        error: shares.err.message ?? shares.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not read the shares' }, { status: 500 });
  }

  return NextResponse.json({
    shares: shares.val.map((entry) => ({
      id: entry.share.id,
      name: entry.share.name,
      protocol: entry.share.protocol,
      host: entry.share.host,
      shareName: entry.share.shareName,
      connection: entry.connection
        ? {
            username: entry.connection.username,
            toolAccess: entry.connection.toolAccess,
            allowDelete: entry.connection.allowDelete,
          }
        : null,
    })),
  });
}
