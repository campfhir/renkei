/**
 * The template catalog the new-code-space form's picker reads: every
 * signed-in tenant member can read it (they need it to create a
 * space), while only operators can add to it (/api/admin/
 * space-templates).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext } from '@/lib/chat/route-support';
import { listCodeSpaceTemplates } from '@/lib/code/space-templates';

export async function GET(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const templates = await listCodeSpaceTemplates();
  return NextResponse.json({ templates });
}
