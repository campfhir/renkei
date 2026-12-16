/**
 * why: a helper, never a gate. Mail filters match on an address, and plenty
 * of addresses a person wants to filter on are not in their directory: a
 * customer, a vendor, an alias. The picker saves typing when the directory
 * knows somebody, and the field accepts any address typed by hand either way.
 *
 * invariant: `key` is the address, not the Graph id, because that is what the
 * event payload carries and so what the filter compares. Storing the id would
 * produce a filter that looks right and matches nothing.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { getOrigin } from '@/lib/get-origin';
import { resolveGraphAccess, str } from '@/lib/mcp-tools/graph/client';
import { addressOf, searchDirectoryUsers } from '@/lib/mcp-tools/graph/directory';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

const RESULT_MAX = 25;

export interface PersonOption {
  key: string;
  label: string;
  hint: string;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const query = (request.nextUrl.searchParams.get('q') ?? '').trim();
  // why: Graph's $search needs something to search for. An empty result with
  // no error lets the picker say "type a name", rather than show a provider
  // error for a question nobody asked.
  if (!query) return NextResponse.json({ options: [] });

  const originResult = await getOrigin(request);
  if (!originResult.ok) {
    logger.error(
      '{actor} searched the Microsoft 365 directory, but the app origin could not be resolved; the picker showed an error: {error}',
      {
        component: 'api/directory/people',
        ...who(session),
        error: originResult.err.message ?? originResult.err.type,
      }
    );
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }

  const context = { subject: session.subject, origin: originResult.val };
  const access = await resolveGraphAccess(context);
  if (typeof access === 'string') {
    return NextResponse.json({ error: access }, { status: 400 });
  }

  const found = await searchDirectoryUsers(context, access.auth, query, RESULT_MAX);
  if (typeof found === 'string') return NextResponse.json({ error: found }, { status: 400 });

  const options: PersonOption[] = found
    .map((user) => ({
      key: addressOf(user).toLowerCase(),
      label: str(user.displayName) || addressOf(user),
      hint: str(user.department) || str(user.jobTitle),
    }))
    // why: a directory entry with no address cannot be filtered on, so
    // offering it would be offering a choice that silently does nothing.
    .filter((option) => option.key !== '');

  return NextResponse.json({ options });
}
