/** The caller's answer to being asked onto a team: `{ accept: true }` joins, false declines. */

import { NextResponse, type NextRequest } from 'next/server';
import { answer, bodyOf, signedIn } from '@/lib/teams/route-support';
import { answerInvitation } from '@/lib/teams/service';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string }> }
): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  const accept = (await bodyOf(request)).accept;
  if (typeof accept !== 'boolean') {
    return NextResponse.json({ error: 'Say whether you accept.' }, { status: 400 });
  }
  return answer(await answerInvitation(session, (await params).teamId, accept));
}
