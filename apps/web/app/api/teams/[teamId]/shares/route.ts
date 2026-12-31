/**
 * Share one thing of the caller's with a team (POST `{ kind, resourceId,
 * access?, changes? }`), or stop (DELETE `?kind=&resourceId=`). Each
 * member is given access as if shared with by name; someone who joins
 * later gets it then, and someone who leaves loses it.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { answer, bodyOf, signedIn } from '@/lib/teams/route-support';
import { isShareKind, shareWithTeam, unshareFromTeam } from '@/lib/teams/shares';

type Params = { params: Promise<{ teamId: string }> };
const UNKNOWN = () => NextResponse.json({ error: 'Unknown kind.' }, { status: 400 });

export async function POST(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  const sent = await bodyOf(request);
  if (!isShareKind(sent.kind) || typeof sent.resourceId !== 'string') return UNKNOWN();
  return answer(
    await shareWithTeam(session, (await params).teamId, sent.kind, sent.resourceId, sent)
  );
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  const kind = request.nextUrl.searchParams.get('kind');
  const resourceId = request.nextUrl.searchParams.get('resourceId') ?? '';
  if (!isShareKind(kind)) return UNKNOWN();
  return answer(await unshareFromTeam(session, (await params).teamId, kind, resourceId));
}
