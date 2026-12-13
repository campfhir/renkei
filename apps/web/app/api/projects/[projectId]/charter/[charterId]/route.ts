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
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { changeCharter } from '@/lib/projects/acting';
import { charterRefusal, openCharter } from '@/lib/projects/charter';
import { loadProject } from '@/lib/projects/projects';
import { actorOf, answer, noSuchProject, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; charterId: string }> };

const noSuchDraft = () => jsonError(404, 'not-found', 'No such draft of the charter');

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
  const me = ready.session.subject;
  const project = await loadProject(me, projectId);
  if (!project) return noSuchProject();
  if (openCharter(project.charters)?.id !== charterId) return noSuchDraft();
  const refusal = charterRefusal({ subject: me, role: ready.access.role }, project, 'withdraw');
  if (refusal) return jsonError(403, 'refused', refusal);
  await getDataStore().projects.deleteCharter(projectId, charterId);
  return NextResponse.json({ ok: true });
}
