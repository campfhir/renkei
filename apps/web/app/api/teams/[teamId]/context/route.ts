/** A team's context, as markdown: its members read it, its leaders replace it. */

import { NextResponse, type NextRequest } from 'next/server';
import { answer, bodyOf, signedIn } from '@/lib/teams/route-support';
import { readContextOfTeam, writeContextOfTeam } from '@/lib/teams/service';

type Params = { params: Promise<{ teamId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  return answer(await readContextOfTeam(session, (await params).teamId));
}

export async function PUT(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  return answer(
    await writeContextOfTeam(session, (await params).teamId, (await bodyOf(request)).markdown)
  );
}
