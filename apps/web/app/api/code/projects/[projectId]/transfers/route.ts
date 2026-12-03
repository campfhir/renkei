/**
 * Puts one of the person's stored files into the project's checkout in
 * the background: POST `{ artifactId, path }` starts a transfer
 * (lib/transfers/transfers.ts) and answers at once with it; the file may
 * be as large as the workspace allows. `/api/transfers` follows it.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { validateWorkspacePath } from '@renkei/connector-sandbox';
import { isString } from '@renkei/guards';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { codeProjectContext } from '@/lib/code/route-access';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { refusalResponse } from '@/lib/uploads/uploads';
import { startWorkspaceTransfer } from '@/lib/transfers/transfers';

export const runtime = 'nodejs';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; chatId?: string }> }
): Promise<Response> {
  const { projectId, chatId } = await params;
  const ready = await codeProjectContext(request, projectId, { write: true, chatId });
  if (!ready.ok) return ready.response;
  const { session, project, workspaceId } = ready.context;
  if (!workspaceId) {
    return jsonError(409, 'not-cloned', 'Clone the repository before adding files to it.');
  }
  const body = await readJsonBody(request);
  const artifactId = body.artifactId;
  if (!isString(artifactId)) return jsonError(400, 'invalid', 'Say which file to add.');
  const path = validateWorkspacePath(body.path, { forWrite: true });
  if (!path.ok || !path.path) {
    return jsonError(400, 'invalid', path.ok ? 'Say where the file goes.' : path.message);
  }
  const started = await startWorkspaceTransfer(who(session), {
    artifactId,
    projectId,
    projectName: project.name,
    workspaceId,
    path: path.path,
    chatId: chatId ?? null,
  });
  if (!started.ok) return refusalResponse(started.refusal);
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'code.files.transfer_started',
    targetKind: 'code_project',
    targetLabel: project.name,
    details: {
      projectId,
      path: path.path,
      artifactId,
      sizeBytes: started.val.sizeBytes,
      transferId: started.val.id,
    },
  });
  return NextResponse.json({ transfer: started.val }, { status: 202 });
}
