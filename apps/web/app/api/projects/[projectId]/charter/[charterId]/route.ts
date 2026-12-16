/**
 * The version of a charter that is being written: its text changed or
 * the draft withdrawn (its author, or whoever changes the plan), sent
 * to the sponsors (`{ step: 'send' }`), and a sponsor's yes (`{ step:
 * 'approve' }`) or its return with a note (`{ step: 'sendBack', note
 * }`). It is in force once as many sponsors have said yes as the
 * project asks for, or when the project manager approves on their
 * behalf (`{ step: 'override' }`). The sponsors are told when it is
 * theirs to answer, and its author when it is answered. An approved
 * version is never changed.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { changeCharter, withdrawCharter } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; charterId: string }> };

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, charterId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await changeCharter(actorOf(ready), charterId, await readJsonBody(request)));
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, charterId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await withdrawCharter(actorOf(ready), charterId));
}
