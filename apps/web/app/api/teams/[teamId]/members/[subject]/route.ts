/**
 * One person's place on a team: a leader makes them a leader or a member,
 * or takes them off (an invitation not yet answered is taken back the same
 * way); anyone takes themselves off, which is leaving.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { answer, bodyOf, signedIn } from '@/lib/teams/route-support';
import { removeFromTeam, setTeamRole } from '@/lib/teams/service';

type Params = { params: Promise<{ teamId: string; subject: string }> };

export async function PATCH(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  const { teamId, subject } = await params;
  return answer(await setTeamRole(session, teamId, subject, (await bodyOf(request)).role));
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  const { teamId, subject } = await params;
  return answer(await removeFromTeam(session, teamId, subject));
}
