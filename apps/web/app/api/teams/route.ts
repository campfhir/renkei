/**
 * Teams of people (lib/teams/service.ts): the caller's teams and the ones
 * they are asked into (for an administrator, every other team as well),
 * and forming a new one, which anyone may.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { answer, bodyOf, signedIn } from '@/lib/teams/route-support';
import { createTeam, listTeams } from '@/lib/teams/service';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  return NextResponse.json(await listTeams(session));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await signedIn(request);
  if (session instanceof NextResponse) return session;
  return answer(await createTeam(session, (await bodyOf(request)).name));
}
