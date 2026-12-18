/**
 * Local code spaces (lib/code/local/create-space.ts): the Renkei CLI
 * makes one for the folder it is started in. They are listed with the
 * person's other code spaces (`GET /api/code/spaces`).
 *
 * The CLI remembers which space each folder is (in the person's config
 * folder, not in the space). When that note is lost — a new config
 * folder, a reinstall — it asks here first, with the machine's name and
 * the folder as it connects with them (`?label=…&root=…`), and carries
 * on in the space this person last connected from there rather than
 * making a second one. Only the person's own connections are looked at,
 * and only a space they can still open answers; otherwise `spaceId` is
 * null and the CLI makes one.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { resolveSpaceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { createLocalCodeSpace } from '@/lib/code/local/create-space';
import { who } from '@/lib/log-actor';

export async function POST(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const created = await createLocalCodeSpace(
    session.subject,
    who(session),
    await readJsonBody(request)
  );
  if (!created.ok) return jsonError(created.status, created.code, created.message);
  return NextResponse.json({ spaceId: created.spaceId, name: created.name }, { status: 201 });
}

export async function GET(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const label = request.nextUrl.searchParams.get('label')?.trim() ?? '';
  const root = request.nextUrl.searchParams.get('root')?.trim() ?? '';
  if (!label || !root) {
    return jsonError(400, 'folder', 'Say which machine and folder the space is for.');
  }
  const last = await getDataStore().codeMachines.getLastForFolder(session.subject, label, root);
  const access = last ? await resolveSpaceAccess(session.subject, last.spaceId) : null;
  const space = last && access ? await getSpaceRow(last.spaceId) : null;
  if (!space?.local) return NextResponse.json({ spaceId: null, name: null });
  return NextResponse.json({ spaceId: space.id, name: space.name });
}
