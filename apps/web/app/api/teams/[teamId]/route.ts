/** One team: read (its members, its leaders, an administrator), rename and delete (a leader). */

import { NextResponse, type NextRequest } from 'next/server';
import { answer, bodyOf, signedIn } from '@/lib/teams/route-support';
import { deleteTeam, renameTeam, teamDetail } from '@/lib/teams/service';

type Params = { params: Promise<{ teamId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  const detail = await teamDetail(session, (await params).teamId);
  return 'ok' in detail ? answer(detail) : NextResponse.json(detail);
}

export async function PATCH(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  return answer(await renameTeam(session, (await params).teamId, (await bodyOf(request)).name));
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  return answer(await deleteTeam(session, (await params).teamId));
}
