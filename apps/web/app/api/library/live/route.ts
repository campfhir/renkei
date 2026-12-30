/**
 * The Library's live results: the caller's words asked of their connected
 * tools, on their own grant (lib/library/live-search.ts). What Jira,
 * Confluence and Microsoft 365 find with their own search comes back as
 * titles, snippets and links; nothing is stored. A tool that is slow or
 * broken is named as such in the answer.
 *
 * A route rather than a server action: the page asks the index and the
 * tools at the same moment, and actions are sent one at a time, which
 * would keep the index's answer waiting on the slowest tool.
 *
 * The `key:value` filters are the index's own and are left out of what the
 * tools are asked; words alone are sent.
 */

import { NextRequest, NextResponse } from 'next/server';
import { parseLogQueryExpr } from '@campfhir/bored-logs';
import { splitQuery } from '@renkei/knowledge';
import { getSessionFromRequest } from '@/lib/session';
import { LIVE_SOURCES, searchLive, type LiveSourceId } from '@/lib/library/live-search';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const params = request.nextUrl.searchParams;
  const trimmed = (params.get('q') ?? '').trim();
  const parsed = trimmed ? parseLogQueryExpr(trimmed) : null;
  const words = parsed && parsed.ok ? splitQuery(parsed.val).terms.join(' ').trim() : trimmed;
  const named = (params.get('sources') ?? '').split(',');
  const asked = LIVE_SOURCES.filter((id): id is LiveSourceId => named.includes(id));
  const after = params.get('after');
  if (!words || asked.length === 0) return NextResponse.json({ sources: [] });

  const sources = await searchLive({
    subject: session.subject,
    query: words,
    sources: asked,
    ...(after ? { after } : {}),
    onProblem: (source, status, error) => {
      logger.warn(
        '{actor} searched their Library, but {source} {outcome}; its live results were left out and the page said so: {error}',
        {
          component: 'api/library/live',
          ...who(session),
          source,
          outcome: status === 'timeout' ? 'did not answer in time' : 'could not be searched',
          error,
        }
      );
    },
  });
  return NextResponse.json({ sources });
}
