/**
 * One deliverable: whoever changes the plan changes anything about it
 * and removes it; a contributor moves their own along, and may take one
 * that is nobody's (lib/projects/roles.ts says which). Handing it in
 * tells whoever signs work off; they make it done, or send it back with
 * a note (`{ sendBack: note }`), and its owner is told either way.
 * `{ helper: agentId | null }` puts one of its owner's bots on it, or
 * takes the bot off (lib/projects/bots.ts); a deliverable that changes
 * hands loses its bot.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore, type DeliverablePatch } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { helperRefusal } from '@/lib/projects/bots';
import { notifyProject } from '@/lib/projects/notify';
import { ownerRefusal } from '@/lib/projects/projects';
import { readDeliverableChange, readHelper, readSendBack } from '@/lib/projects/requests';
import { canChangePlan, deliverableChangeRefusal, isProjectRole } from '@/lib/projects/roles';
import { projectRequest, projectSeal } from '@/lib/projects/route-support';
import { sendBackRefusal, signersOf, signsOff } from '@/lib/projects/sign-off';
import { getIdentityDisplay } from '@/lib/identity';

type Params = { params: Promise<{ projectId: string; deliverableId: string }> };

const noSuchDeliverable = () => jsonError(404, 'not-found', 'No such deliverable');

async function nameOf(subject: string): Promise<string> {
  const identity = await getIdentityDisplay(subject);
  return identity?.displayName || identity?.email || 'Someone';
}

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, deliverableId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const body = await readJsonBody(request);
  const store = getDataStore();
  const [deliverables, memberRows] = await Promise.all([
    store.projects.listDeliverables([projectId]),
    store.projects.listMembers([projectId]),
  ]);
  const deliverable = deliverables.find((row) => row.id === deliverableId);
  if (!deliverable) return noSuchDeliverable();
  const members = memberRows.flatMap((member) =>
    isProjectRole(member.role) ? [{ subject: member.subject, role: member.role }] : []
  );
  const me = ready.session.subject;
  const told = {
    actorSubject: me,
    projectName: ready.access.project.name,
    refUrl: `/projects/${projectId}/deliverables/${deliverableId}`,
  };

  const sentBack = readSendBack(body);
  if (sentBack) {
    if (!sentBack.ok) return jsonError(400, 'invalid', sentBack.error);
    const refusal = sendBackRefusal(members, me, deliverable);
    if (refusal) return jsonError(403, 'refused', refusal);
    const sealing = await projectSeal(ready);
    if (!sealing.ok) return sealing.response;
    await store.projects.updateDeliverable(projectId, deliverableId, {
      status: 'in_progress',
      reviewedBy: me,
      reviewedAt: new Date(),
      reviewNote: sealing.seal(sentBack.value),
    });
    notifyProject({
      ...told,
      kind: 'project_sent_back',
      to: [deliverable.ownerSubject],
      headline: `${await nameOf(me)} sent “${deliverable.name}” back with a note`,
    });
    return NextResponse.json({ ok: true });
  }

  const helper = readHelper(body);
  if (helper) {
    const bots = (await store.projects.listBots([projectId])).map((bot) => ({
      agentId: bot.agentId,
      broughtBy: bot.broughtBy,
    }));
    const refusal = helperRefusal(ready.access.role, me, deliverable, bots, helper.agentId);
    if (refusal) return jsonError(403, 'refused', refusal);
    await store.projects.updateDeliverable(projectId, deliverableId, {
      helperAgentId: helper.agentId,
    });
    return NextResponse.json({ ok: true });
  }

  const read = readDeliverableChange(body);
  if (!read.ok) return jsonError(400, 'invalid', read.error);
  const { doneWhen, ...change } = read.value;
  const refusal = deliverableChangeRefusal(
    ready.access.role,
    me,
    deliverable,
    read.value,
    signsOff(members, me)
  );
  if (refusal) return jsonError(403, 'refused', refusal);
  if (change.ownerSubject) {
    const unfit = await ownerRefusal(projectId, change.ownerSubject);
    if (unfit) return jsonError(400, 'invalid', unfit);
  }
  const patch: DeliverablePatch = { ...change };
  // A bot helps the person who brought it in: it does not follow the work to someone else.
  if (change.ownerSubject !== undefined && change.ownerSubject !== deliverable.ownerSubject)
    patch.helperAgentId = null;
  if (doneWhen !== undefined) {
    const sealing = await projectSeal(ready);
    if (!sealing.ok) return sealing.response;
    patch.doneWhen = doneWhen.length > 0 ? sealing.seal(JSON.stringify(doneWhen)) : null;
  }
  const moved = change.status !== undefined && change.status !== deliverable.status;
  if (moved && change.status === 'in_review') patch.handedInAt = new Date();
  if (moved && change.status === 'done') {
    patch.reviewedBy = me;
    patch.reviewedAt = new Date();
    patch.reviewNote = null;
  }
  const updated = await store.projects.updateDeliverable(projectId, deliverableId, patch);
  if (!updated) return noSuchDeliverable();
  if (moved && change.status === 'in_review')
    notifyProject({
      ...told,
      kind: 'project_sign_off_waiting',
      to: signersOf(members).map((member) => member.subject),
      headline: `${await nameOf(me)} handed in “${deliverable.name}” for you to sign off`,
    });
  if (moved && change.status === 'done')
    notifyProject({
      ...told,
      kind: 'project_signed_off',
      to: [change.ownerSubject ?? deliverable.ownerSubject],
      headline: `${await nameOf(me)} signed off “${deliverable.name}”`,
    });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, deliverableId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canChangePlan(ready.access.role))
    return jsonError(
      403,
      'read-only',
      'Only the project manager and product owner change the plan.'
    );
  const deleted =
    isUuid(deliverableId) &&
    (await getDataStore().projects.deleteDeliverable(projectId, deliverableId));
  return deleted ? NextResponse.json({ ok: true }) : noSuchDeliverable();
}
