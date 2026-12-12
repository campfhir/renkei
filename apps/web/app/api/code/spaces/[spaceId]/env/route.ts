/**
 * The space's environment — the variables its commands run with. GET
 * lists names and dates (any member). PUT replaces the whole set from
 * the text of a `.env` file (editors): the text is parsed here, the
 * pairs go to the sandbox worker once, the worker seals them, and this
 * process keeps and echoes nothing but the names. DELETE removes one
 * variable by name (editors).
 *
 * Deliberately NOT an MCP tool: the model may list the names, and the
 * worker puts the values in a command's environment, but supplying them
 * is a person's gesture, made here with their own session.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { validateEnvName } from '@renkei/connector-sandbox';
import { clientFailure, sandboxWorkspacesEnabled, sbEnvDelete } from '@renkei/sandbox-client';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { resolveResourceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import { spaceEnv, replaceSpaceEnv } from '@/lib/code/spaces';
import { codeSpaceTarget } from '@/lib/code/scope';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';

const DOTENV_MAX_CHARS = 200_000;

async function spaceFor(request: NextRequest, spaceId: string, edit: boolean) {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return { ok: false as const, response: ready.response };
  const { session } = ready.context;
  const access = await resolveResourceAccess(session.subject, 'space', spaceId);
  if (!access)
    return { ok: false as const, response: jsonError(404, 'not-found', 'No such space') };
  if (edit && access.role === 'viewer') {
    return {
      ok: false as const,
      response: jsonError(403, 'read-only', 'Only editors can change this space’s environment.'),
    };
  }
  const space = await getSpaceRow(spaceId);
  // A local code space has no environment here: its commands run on the person's machine.
  if (!space || space.kind !== 'code' || space.local) {
    return { ok: false as const, response: jsonError(404, 'not-found', 'No such space') };
  }
  return { ok: true as const, space, session };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const found = await spaceFor(request, spaceId, false);
  if (!found.ok) return found.response;
  return NextResponse.json({ variables: await spaceEnv(found.space) });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const found = await spaceFor(request, spaceId, true);
  if (!found.ok) return found.response;
  const body = await readJsonBody(request);
  const text = typeof body.env === 'string' ? body.env : '';
  if (text.length > DOTENV_MAX_CHARS) return jsonError(413, 'invalid', 'The .env is too large.');
  const replaced = await replaceSpaceEnv(found.space, text);
  if (!replaced.ok) return jsonError(replaced.status, 'env', replaced.message);
  recordAuditEvent({
    actorSubject: found.session.subject,
    action: 'code.env.replaced',
    targetKind: 'code_project',
    targetLabel: found.space.name,
    details: { spaceId, names: replaced.val.variables.map((variable) => variable.name) },
  });
  return NextResponse.json({ variables: replaced.val.variables, problems: replaced.val.problems });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const found = await spaceFor(request, spaceId, true);
  if (!found.ok) return found.response;
  if (!(await sandboxWorkspacesEnabled())) {
    return jsonError(503, 'unavailable', 'Code workspaces are not enabled on this deployment.');
  }
  const body = await readJsonBody(request);
  const name = validateEnvName(body.name);
  if (!name.ok) return jsonError(400, 'invalid', name.message);
  const deleted = await sbEnvDelete(codeSpaceTarget(spaceId), name.name);
  if (!deleted.ok) {
    const failure = clientFailure(deleted.err);
    if (failure.status !== 400 && failure.status !== 404) {
      logger[failure.status >= 500 ? 'error' : 'warn'](
        'Sandbox request failed ({status}): {error}',
        {
          component: 'api/code/spaces/env',
          subject: found.session.subject,
          spaceId,
          operation: 'deleted',
          status: failure.status,
          error:
            'message' in deleted.err && deleted.err.message ? deleted.err.message : failure.message,
        }
      );
    }
    return jsonError(failure.status, 'env', failure.message);
  }
  recordAuditEvent({
    actorSubject: found.session.subject,
    action: 'code.env.deleted',
    targetKind: 'code_project',
    targetLabel: found.space.name,
    details: { spaceId, name: name.name },
  });
  return NextResponse.json({ ok: true });
}
