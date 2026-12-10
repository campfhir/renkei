/**
 * The machine's folder changed: the Renkei CLI says so after each burst
 * of changes settles (apps/cli/internal/watch). Only that — nothing of
 * what changed is sent or kept; a project page open on the files reads
 * them again (`…/projects/[projectId]/files/watch`). Only the person
 * whose machine it is says it, and only while it is connected.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { chatRequestContext } from '@/lib/chat/route-support';
import { wake } from '@/lib/code/local/machine';
import { isUuid } from '@/lib/uuid';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ machineId: string }> }
): Promise<Response> {
  const { machineId } = await params;
  const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!isUuid(machineId)) return notFound();
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const store = getDataStore().codeMachines;
  const machine = await store.get(machineId);
  if (!machine || machine.subject !== ready.context.session.subject) return notFound();
  if (!(await store.markFilesChanged(machine.id, new Date()))) return notFound();
  wake(`files:${machine.id}`);
  return new NextResponse(null, { status: 204 });
}
