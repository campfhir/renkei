/**
 * Report a problem to the organization's administrators.
 *
 * Anyone signed in may. What is stored is what they wrote and the page they
 * were on; their recent activity lines go with it only when they ticked the
 * box. Administrators who have not switched it off are told at once.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { notifyAdminsOfIssue } from '@renkei/notifications';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { recordAuditEvent } from '@/lib/audit-events';
import { recentActivityOf } from '@/lib/reports/activity';
import { chatIdOf, parseIssue, type IssueDetails } from '@/lib/reports/shape';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function POST(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  const parsed = parseIssue(body);
  if (!parsed.ok) return jsonError(400, 'bad-request', parsed.error);
  const now = new Date();

  const details: IssueDetails = {
    ...(parsed.value.browser ? { browser: parsed.value.browser } : {}),
  };
  if (parsed.value.includeActivity) {
    try {
      details.activity = await recentActivityOf(session.subject, now);
    } catch (error) {
      // The report matters more than its attachment: it is filed without.
      logger.warn(
        '{actor} reported a problem and asked to attach their recent activity, but the log could not be read; the report was filed without it: {error}',
        {
          component: 'api/reports',
          ...who(session),
          error: error instanceof Error ? error.message : String(error),
        }
      );
    }
  }

  const report = await getDataStore().reports.fileIssue({
    subject: session.subject,
    comment: parsed.value.comment,
    page: parsed.value.page,
    chatId: chatIdOf(body.chatId),
    details,
  });
  recordAuditEvent({ actorSubject: session.subject, action: 'report.filed' });
  const told = await notifyAdminsOfIssue({
    reportId: report.id,
    reporterSubject: session.subject,
    reporterName: session.actor.displayName,
    now,
  }).catch(() => []);
  logger.info('{actor} reported a problem from {page}; {told} administrators were told', {
    component: 'api/reports',
    ...who(session),
    reportId: report.id,
    page: report.page ?? 'an unnamed page',
    told: told.length,
  });
  return NextResponse.json({ id: report.id }, { status: 201 });
}
