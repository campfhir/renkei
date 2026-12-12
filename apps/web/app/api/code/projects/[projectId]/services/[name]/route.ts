/**
 * One of a code project's services, by name: GET its last log lines
 * (any member; `?lines=` up to the worker's ceiling), DELETE stops and
 * removes it with its data (editors) — what a chat's code_service_stop
 * does, from the page.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { validateServiceName } from '@renkei/connector-sandbox';
import {
  clientFailure,
  sandboxServicesEnabled,
  sbServiceLogs,
  sbServiceStop,
} from '@renkei/sandbox-client';
import { jsonError } from '@/lib/chat/route-support';
import { codeProjectContext } from '@/lib/code/route-access';
import { codeProjectTarget } from '@/lib/code/scope';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; name: string }> }
): Promise<Response> {
  const { projectId, name: rawName } = await params;
  const ready = await codeProjectContext(request, projectId);
  if (!ready.ok) return ready.response;
  const name = validateServiceName(rawName);
  if (!name.ok) return jsonError(404, 'not-found', 'No such service');
  if (!(await sandboxServicesEnabled())) {
    return jsonError(
      503,
      'unavailable',
      'Code project services are not enabled on this deployment.'
    );
  }
  const lines = Number(request.nextUrl.searchParams.get('lines') ?? '');
  const got = await sbServiceLogs(codeProjectTarget(projectId), {
    name: name.name,
    ...(Number.isFinite(lines) && lines > 0 ? { lines } : {}),
  });
  if (!got.ok) {
    const failure = clientFailure(got.err);
    if (failure.status !== 400 && failure.status !== 404) {
      logger[failure.status >= 500 ? 'error' : 'warn'](
        'Sandbox request failed ({status}): {error}',
        {
          component: 'api/code/projects/services',
          subject: ready.context.session.subject,
          projectId,
          operation: 'got',
          status: failure.status,
          error: 'message' in got.err && got.err.message ? got.err.message : failure.message,
        }
      );
    }
    return jsonError(failure.status, 'sandbox', failure.message);
  }
  return NextResponse.json(got.val);
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; name: string }> }
): Promise<Response> {
  const { projectId, name: rawName } = await params;
  const ready = await codeProjectContext(request, projectId, { write: true });
  if (!ready.ok) return ready.response;
  const name = validateServiceName(rawName);
  if (!name.ok) return jsonError(404, 'not-found', 'No such service');
  if (!(await sandboxServicesEnabled())) {
    return jsonError(
      503,
      'unavailable',
      'Code project services are not enabled on this deployment.'
    );
  }
  const stopped = await sbServiceStop(codeProjectTarget(projectId), name.name);
  if (!stopped.ok) {
    const failure = clientFailure(stopped.err);
    if (failure.status !== 400 && failure.status !== 404) {
      logger[failure.status >= 500 ? 'error' : 'warn'](
        'Sandbox request failed ({status}): {error}',
        {
          component: 'api/code/projects/services',
          subject: ready.context.session.subject,
          projectId,
          operation: 'stopped',
          status: failure.status,
          error:
            'message' in stopped.err && stopped.err.message ? stopped.err.message : failure.message,
        }
      );
    }
    return jsonError(failure.status, 'sandbox', failure.message);
  }
  recordAuditEvent({
    actorSubject: ready.context.session.subject,
    action: 'code.services.stopped',
    targetKind: 'code_project',
    targetLabel: ready.context.project.name,
    details: { projectId, name: stopped.val.name, image: stopped.val.image },
  });
  return NextResponse.json({ service: stopped.val });
}
