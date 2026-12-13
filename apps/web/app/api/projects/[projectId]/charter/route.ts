/**
 * A new version of a project's charter, as a draft: the first by the
 * project manager or product owner, a change to the one in force by
 * anyone on the project. One version is written at a time
 * (lib/projects/charter.ts has the rules).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { charterRefusal } from '@/lib/projects/charter';
import { loadProject } from '@/lib/projects/projects';
import { readCharterDraft } from '@/lib/projects/requests';
import { noSuchProject, projectRequest, projectSeal } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string }> };

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const read = readCharterDraft(await readJsonBody(request));
  if (!read.ok) return jsonError(400, 'invalid', read.error);
  const me = ready.session.subject;
  const project = await loadProject(me, projectId);
  if (!project) return noSuchProject();
  const refusal = charterRefusal({ subject: me, role: ready.access.role }, project, 'write');
  if (refusal) return jsonError(403, 'refused', refusal);
  const sealing = await projectSeal(ready);
  if (!sealing.ok) return sealing.response;
  const id = await getDataStore().projects.addCharter(projectId, {
    authorSubject: me,
    body: sealing.seal(JSON.stringify(read.value.text)),
    summary: read.value.summary ? sealing.seal(read.value.summary) : null,
  });
  if (!id) return jsonError(409, 'refused', 'A version is already being written. One at a time.');
  return NextResponse.json({ id }, { status: 201 });
}
