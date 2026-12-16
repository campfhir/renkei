import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { getSessionFromRequest } from '@/lib/session';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

/**
 * security: this once had no authentication. A caller supplied an
 * `accountId` and the route checked only that some grant existed for it.
 * "This account has a grant" is not "the caller is this account", so anyone
 * could enumerate account ids against it.
 *
 * why: the operator path was an `x-operator-key` header compared against an
 * env var whose name could not be set by ordinary means, so the branch always
 * fell through to its 403. The session role check the sibling logs and
 * sessions routes use replaced it, rather than carrying a second auth scheme
 * that never worked.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  // security: roles come from the server-side session, never from a
  // client-supplied header or cookie.
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const userRoles = new Set(session.roles);

  try {
    if (userRoles.has('renkei-operator')) {
      return NextResponse.json({
        role: 'renkei-operator',
        roles: [...userRoles],
        type: 'tenant',
        message: 'Audit logs are stored with @campfhir/bored-logs',
        logsProvider: 'bored-logs',
        logContext: 'mcp',
      });
    }

    // security: the account id is derived from the caller's own grant, not read
    // from the query string, so there is nothing for a caller to point at
    // another user.
    //
    // invariant: a grant with a NULL subject predates per-user ownership and
    // never matches.
    if (userRoles.has('renkei-user')) {
      const [grant] = await getDataStore().providerGrants.listForSubject(session.subject, {
        provider: 'atlassian',
      });

      if (!grant) {
        return NextResponse.json({ error: 'No Jira grant for this user' }, { status: 403 });
      }

      const accountId = grant.accountId;

      // why: a caller may still name an account, but only their own. Silently
      // serving their own logs under someone else's id would misreport whose
      // activity was returned.
      const requestedAccountId = new URL(request.url).searchParams.get('accountId');
      if (requestedAccountId && requestedAccountId !== accountId) {
        return NextResponse.json({ error: 'Cannot view other users audit logs' }, { status: 403 });
      }

      return NextResponse.json({
        role: 'renkei-user',
        roles: [...userRoles],
        type: 'user',
        accountId,
        message: 'Audit logs are stored with @campfhir/bored-logs',
        logsProvider: 'bored-logs',
        logContext: `mcp:${accountId}`,
      });
    }

    return NextResponse.json({ error: 'Invalid user role' }, { status: 403 });
  } catch (error) {
    logger.error(
      '{actor} asked where their audit logs are, but the answer failed; they saw an error: {error}',
      {
        component: 'api/audit',
        ...who(session),
        roles: [...userRoles],
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return NextResponse.json({ error: 'Failed to fetch audit logs' }, { status: 500 });
  }
}
