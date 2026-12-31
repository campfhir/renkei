/** Ask someone to join a team: a leader's call. They are a member once they accept. */

import { NextResponse, type NextRequest } from 'next/server';
import { answer, bodyOf, signedIn } from '@/lib/teams/route-support';
import { inviteToTeam } from '@/lib/teams/service';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string }> }
): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  const sent = await bodyOf(request);
  return answer(await inviteToTeam(session, (await params).teamId, sent.subject, sent.role));
}
