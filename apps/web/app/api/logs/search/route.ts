import { NextRequest, NextResponse } from 'next/server';
import { getDataStore, type LogCipher } from '@renkei/db';
import { resolveLogCipher } from '@/lib/log-encryption';
import { buildLogQueryOptions } from '@/lib/log-query';
import { getSessionFromRequest } from '@/lib/session';
import type { LogRow } from '@campfhir/bored-logs';

/**
 * invariant: undefined unless LOG_ENCRYPTION_KEY is set; the cipher is for
 * secure()-stored attributes.
 */
function logCipher(): LogCipher | undefined {
  const resolved = resolveLogCipher();
  return resolved.state === 'on'
    ? { encrypt: resolved.cipher.encrypt, decrypt: resolved.cipher.decrypt }
    : undefined;
}

async function runQuery(
  options: ReturnType<typeof buildLogQueryOptions>
): Promise<{ ok: true; logs: LogRow[] } | { ok: false; message: string }> {
  try {
    return { ok: true, logs: await getDataStore().activityLogs.search(options, logCipher()) };
  } catch (error) {
    console.error('Query error:', error);
    return {
      ok: false,
      message: (error instanceof Error && error.message) || 'Failed to query logs',
    };
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const requestedAccountId = searchParams.get('accountId');

  // security: roles come from the server-side session, never from a
  // client-supplied cookie.
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const userRoles = new Set(session.roles);

  try {
    let userQuery: string | null = null;
    try {
      const body = await request.json();
      userQuery = body?.query || body?.filter || null;
    } catch {
      // why: no body means an empty query.
    }

    // security: a renkei-operator sees the logs of the whole tenant; a
    // renkei-user only their own.

    if (userRoles.has('renkei-operator')) {
      const result = await runQuery(buildLogQueryOptions(userQuery));

      if (!result.ok) {
        return NextResponse.json({ error: result.message }, { status: 500 });
      }

      return NextResponse.json({
        role: 'renkei-operator',
        roles: [...userRoles],
        query: userQuery || undefined,
        logs: result.logs,
        count: result.logs.length,
      });
    }

    if (userRoles.has('renkei-user')) {
      // security: the account id is derived from the caller's own grant, never
      // read from the query string. "This account has a grant" is not "the
      // caller owns this account", so trusting a client-supplied accountId let
      // any user read another user's logs. A grant with a NULL subject predates
      // per-user ownership and never matches.
      const accountId = await getDataStore().personalAccount.providerAccountId(
        session.subject,
        'atlassian'
      );

      // why: a caller may still name an account, but only their own. Serving
      // their own logs under someone else's id would misreport whose activity
      // these are.
      if (requestedAccountId && requestedAccountId !== accountId) {
        return NextResponse.json({ error: 'Cannot view other users logs' }, { status: 403 });
      }

      const result = await runQuery(
        buildLogQueryOptions(userQuery, { accountId, subject: session.subject })
      );

      if (!result.ok) {
        return NextResponse.json({ error: result.message }, { status: 500 });
      }

      return NextResponse.json({
        role: 'renkei-user',
        roles: [...userRoles],
        accountId,
        query: userQuery || undefined,
        logs: result.logs,
        count: result.logs.length,
      });
    }

    return NextResponse.json({ error: 'Invalid user role' }, { status: 403 });
  } catch (error) {
    console.error('Failed to fetch logs:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to fetch logs' },
      { status: 500 }
    );
  }
}
