/**
 * Stop watching: the person ends their chat's watch of a pull request
 * from the indicator above the message box — what code_pr_unsubscribe
 * does when the chat is asked (lib/code/pr-tools.ts). Owner only, and
 * only a watch of their own in this chat: a viewer of a shared chat sees
 * what is watched, and stops nothing. A watch that is already over
 * answers the same as one just stopped.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { getChatForOwner } from '@/lib/chat/store';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string; watchId: string }> }
): Promise<Response> {
  const { chatId, watchId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const chat = await getChatForOwner(session.subject, chatId);
  if (!chat) return jsonError(404, 'not-found', 'No such chat');
  const store = getDataStore().codeProjects;
  const watch = (await store.listChatPrSubscriptions(chat.id)).find(
    (candidate) => candidate.id === watchId && candidate.subscriberSubject === session.subject
  );
  if (!watch) return NextResponse.json({ ok: true, stopped: false });
  await store.cancelPrSubscription({
    provider: watch.provider,
    repoFullName: watch.repoFullName,
    prNumber: watch.prNumber,
    subscriberSubject: watch.subscriberSubject,
  });
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'code.pr.unsubscribed',
    targetKind: 'code_project',
    targetLabel: watch.repoFullName,
    details: { projectId: chat.projectId, chatId: chat.id, number: watch.prNumber },
  });
  logger.info('{actor} stopped their chat watching pull request #{pr} on {repo}', {
    component: 'code/pr-tools',
    ...who(session),
    chatId: chat.id,
    pr: watch.prNumber,
    repo: watch.repoFullName,
  });
  return NextResponse.json({ ok: true, stopped: true });
}
