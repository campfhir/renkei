/**
 * A person's photo, served to anyone signed in: a colleague's face is
 * shown beside their name wherever the app names them. Only the person
 * sets it (/api/account/photo).
 */

import { NextRequest, NextResponse } from 'next/server';
import { photoResponse } from '@/lib/photos/store';
import { getSessionFromRequest } from '@/lib/session';

type Params = { params: Promise<{ subject: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { subject } = await params;
  const session = await getSessionFromRequest(request);
  if (!session) return new NextResponse(null, { status: 401 });
  return photoResponse({ kind: 'person', id: subject });
}
