/**
 * why: separate from the GET that offers a draft, because being shown a draft
 * and taking it are different acts. Dismissing the offer must leave the draft
 * available, since "not now" and "never" are different answers.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { consumeDraft } from '@/lib/agents/draft-store';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
): Promise<NextResponse> {
  const { draftId } = await params;
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  // security: owner-scoped inside consumeDraft, so a draft id belonging to
  // somebody else is a no-op rather than an error that confirms the id
  // exists.
  await consumeDraft(session.subject, draftId);
  return NextResponse.json({ ok: true });
}
