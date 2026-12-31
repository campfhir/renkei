/**
 * The teams one thing of the caller's is shared with, and the teams it
 * could be (`?kind=agent|chat|space|prompt_library|artifact&resourceId=`).
 * Owner only: anyone else's thing is a 404.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { answer, signedIn } from '@/lib/teams/route-support';
import { isShareKind, listTeamShares } from '@/lib/teams/shares';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  const kind = request.nextUrl.searchParams.get('kind');
  const resourceId = request.nextUrl.searchParams.get('resourceId') ?? '';
  if (!isShareKind(kind)) return NextResponse.json({ error: 'Unknown kind.' }, { status: 400 });
  return answer(await listTeamShares(session, kind, resourceId));
}
