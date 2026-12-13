/**
 * The version of a charter that is being written: its text changed or
 * the draft withdrawn (its author, or whoever changes the plan), sent
 * to the sponsor (`{ step: 'send' }`), and approved or sent back with a
 * note by the sponsor (`{ step: 'approve' }`, `{ step: 'sendBack', note
 * }`). The sponsor is told when it is theirs to answer, and its author
 * when it is answered. An approved version is never changed.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { charterRefusal, openCharter } from '@/lib/projects/charter';
import { notifyProject } from '@/lib/projects/notify';
import { loadProject } from '@/lib/projects/projects';
import { readCharterDecision, readCharterDraft } from '@/lib/projects/requests';
import { noSuchProject, projectRequest, projectSeal } from '@/lib/projects/route-support';
import { getIdentityDisplay } from '@/lib/identity';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

type Params = { params: Promise<{ projectId: string; charterId: string }> };

const noSuchDraft = () => jsonError(404, 'not-found', 'No such draft of the charter');

async function nameOf(subject: string): Promise<string> {
  const identity = await getIdentityDisplay(subject);
  return identity?.displayName || identity?.email || 'Someone';
}

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, charterId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const me = ready.session.subject;
  const project = await loadProject(me, projectId);
  if (!project) return noSuchProject();
  const open = openCharter(project.charters);
  if (!open || open.id !== charterId) return noSuchDraft();
  const actor = { subject: me, role: ready.access.role };
  const body = await readJsonBody(request);
  const store = getDataStore();
  const told = {
    actorSubject: me,
    projectName: project.name,
    refUrl: `/projects/${projectId}?tab=charter`,
  };

  const decision = readCharterDecision(body);
  if (!decision) {
    const read = readCharterDraft(body);
    if (!read.ok) return jsonError(400, 'invalid', read.error);
    const refusal = charterRefusal(actor, project, 'edit');
    if (refusal) return jsonError(403, 'refused', refusal);
    const sealing = await projectSeal(ready);
    if (!sealing.ok) return sealing.response;
    await store.projects.updateCharter(projectId, charterId, {
      body: sealing.seal(JSON.stringify(read.value.text)),
      summary: read.value.summary ? sealing.seal(read.value.summary) : null,
    });
    return NextResponse.json({ ok: true });
  }

  if (!decision.ok) return jsonError(400, 'invalid', decision.error);
  const refusal = charterRefusal(actor, project, decision.value.step);
  if (refusal) return jsonError(403, 'refused', refusal);
  const name = await nameOf(me);
  if (decision.value.step === 'send') {
    await store.projects.updateCharter(projectId, charterId, {
      status: 'waiting',
      sentAt: new Date(),
    });
    notifyProject({
      ...told,
      kind: 'project_charter_waiting',
      to: [project.sponsorSubject],
      headline: `${name} sent you the charter of “${project.name}” to approve`,
    });
    return NextResponse.json({ ok: true });
  }
  if (decision.value.step === 'sendBack') {
    const sealing = await projectSeal(ready);
    if (!sealing.ok) return sealing.response;
    await store.projects.updateCharter(projectId, charterId, {
      status: 'draft',
      decidedBy: me,
      decidedAt: new Date(),
      note: sealing.seal(decision.value.note),
    });
    notifyProject({
      ...told,
      kind: 'project_charter_sent_back',
      to: [open.authorSubject],
      headline: `${name} sent the charter of “${project.name}” back with a note`,
    });
    return NextResponse.json({ ok: true });
  }
  await store.projects.updateCharter(projectId, charterId, {
    status: 'approved',
    decidedBy: me,
    decidedAt: new Date(),
    note: null,
  });
  logger.info('{actor} approved version {version} of the charter of the project "{project}"', {
    component: 'api/projects',
    ...who(ready.session),
    version: open.version,
    project: project.name,
    projectId,
  });
  notifyProject({
    ...told,
    kind: 'project_charter_approved',
    to: [open.authorSubject],
    headline: `${name} approved the charter of “${project.name}”`,
  });
  return NextResponse.json({ ok: true });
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
