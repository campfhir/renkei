/** What every teams route does the same way: who is asking, the body, and a service answer as a response. */

import { NextResponse, type NextRequest } from 'next/server';
import { recordOrNull } from '@renkei/guards';
import { getSessionFromRequest, type Session } from '@/lib/session';
import type { Refused } from './service';

export async function signedIn(request: NextRequest): Promise<Session | NextResponse> {
  const session = await getSessionFromRequest(request);
  return session ?? NextResponse.json({ error: 'Not signed in' }, { status: 401 });
}

export async function bodyOf(request: NextRequest): Promise<Record<string, unknown>> {
  return recordOrNull(await request.json().catch(() => null)) ?? {};
}

/** A service answer as JSON: what happened, or the refusal's words under its status. */
export function answer(result: ({ ok: true } & object) | Refused): NextResponse {
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  const { ok: _ok, ...rest } = result;
  return NextResponse.json(rest);
}
