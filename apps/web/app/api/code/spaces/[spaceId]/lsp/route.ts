/**
 * Language servers for the code pane's editor.
 *
 * GET: which servers the sandbox worker can start, and whether the
 * space's checkout is ready for one — the pane decides from this
 * whether a file gets a language server or the tokenizer alone.
 *
 * POST `{ server, clientId }`: start a server (or get the editor's
 * existing one back) for the space's checkout; answers the session's
 * id and the server's capabilities. The server runs on the worker as
 * the space's own uid, in its checkout, and speaks to the editor
 * through `…/lsp/[sessionId]`. Any member of the space may have one:
 * it reads the repository the way the tree and the files route do, and
 * writes nothing the editor does not save through the files route.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { LSP_CLIENT_ID_PATTERN, isLanguageServerId } from '@renkei/connector-sandbox';
import {
  clientFailure,
  sandboxWorkspacesEnabled,
  sbLspLanguages,
  sbLspOpen,
} from '@renkei/sandbox-client';
import { jsonError } from '@/lib/chat/route-support';
import { spaceWorkspace } from '@/lib/code/spaces';
import { codeSpaceContext } from '@/lib/code/route-access';
import { codeSpaceTarget } from '@/lib/code/scope';
import { logger } from '@/lib/logger';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string; chatId?: string }> }
): Promise<Response> {
  const { spaceId, chatId } = await params;
  const ready = await codeSpaceContext(request, spaceId, { chatId });
  if (!ready.ok) return ready.response;
  const { space, workspaceId } = ready.context;
  if (!(await sandboxWorkspacesEnabled())) {
    return NextResponse.json({ available: [], ready: false });
  }
  const target = codeSpaceTarget(spaceId);
  const [languages, workspace] = await Promise.all([
    sbLspLanguages(target),
    spaceWorkspace(space, workspaceId),
  ]);
  return NextResponse.json({
    available: languages.ok ? languages.val : [],
    ready: workspace?.status === 'ready',
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string; chatId?: string }> }
): Promise<Response> {
  const { spaceId, chatId } = await params;
  const ready = await codeSpaceContext(request, spaceId, { chatId });
  if (!ready.ok) return ready.response;
  const { workspaceId } = ready.context;
  if (!(await sandboxWorkspacesEnabled())) {
    return jsonError(503, 'unavailable', 'Code workspaces are not enabled on this deployment.');
  }
  if (!workspaceId) {
    return jsonError(409, 'not-cloned', 'Send a message so a chat clones the repository first.');
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, 'invalid', 'Say which server.');
  }
  const server = typeof body === 'object' && body !== null && 'server' in body ? body.server : null;
  const clientId =
    typeof body === 'object' && body !== null && 'clientId' in body ? body.clientId : null;
  if (!isLanguageServerId(server)) return jsonError(400, 'invalid', 'Unknown language server.');
  if (typeof clientId !== 'string' || !LSP_CLIENT_ID_PATTERN.test(clientId)) {
    return jsonError(400, 'invalid', 'A client id is required.');
  }
  const opened = await sbLspOpen(codeSpaceTarget(spaceId), {
    id: workspaceId,
    server,
    clientId,
  });
  if (!opened.ok) {
    const failure = clientFailure(opened.err);
    if (failure.status !== 400 && failure.status !== 404) {
      logger[failure.status >= 500 ? 'error' : 'warn'](
        'Sandbox request failed ({status}): {error}',
        {
          component: 'api/code/spaces/lsp',
          subject: ready.context.session.subject,
          spaceId,
          chatId,
          operation: 'opened',
          status: failure.status,
          error:
            'message' in opened.err && opened.err.message ? opened.err.message : failure.message,
        }
      );
    }
    return jsonError(failure.status, 'lsp', failure.message);
  }
  return NextResponse.json({ session: opened.val });
}
