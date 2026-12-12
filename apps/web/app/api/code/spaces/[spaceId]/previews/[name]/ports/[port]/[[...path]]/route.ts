/**
 * One named port of a preview: everything under
 * `/api/code/spaces/[spaceId]/previews/[name]/ports/[port]/` is relayed
 * to that port of the preview's server, as `…/app/` relays the first port
 * (app/[[...path]]/route.ts) — a UI's API on the same preview, a second
 * service a monorepo's dev script starts. The same handler serves
 * `/chats/[chatId]/previews/[name]/ports/[port]/`.
 */

import type { NextRequest } from 'next/server';
import {
  previewProxyPath,
  validatePreviewName,
  validatePreviewPortName,
} from '@renkei/connector-sandbox';
import { jsonError } from '@/lib/chat/route-support';
import { codeSpaceContext } from '@/lib/code/route-access';
import { codeSpaceTarget } from '@/lib/code/scope';
import { previewRelay } from '@/lib/code/previews';
import { hostMemberPath } from '@/lib/code/preview-host';
import { movedToPreviewHost } from '@/lib/code/preview-host-server';

type Params = Promise<{
  spaceId: string;
  chatId?: string;
  name: string;
  port: string;
  path?: string[];
}>;

async function relay(request: NextRequest, { params }: { params: Params }): Promise<Response> {
  const { spaceId, chatId, name: rawName, port: rawPort, path } = await params;
  const ready = await codeSpaceContext(request, spaceId, { chatId });
  if (!ready.ok) return ready.response;
  const name = validatePreviewName(rawName);
  const port = validatePreviewPortName(rawPort);
  if (!name.ok || !port.ok) return jsonError(404, 'not-found', 'No such preview port');
  const moved = await movedToPreviewHost(
    request,
    hostMemberPath({ spaceId, chatId: chatId ?? null, name: name.name, port: port.name }),
    path
  );
  if (moved) return moved;
  return previewRelay(
    request,
    { subject: codeSpaceTarget(spaceId).subject, name: name.name, port: port.name },
    {
      prefix: previewProxyPath({
        spaceId,
        chatId: chatId ?? null,
        name: name.name,
        port: port.name,
      }),
      path,
    }
  );
}

export const GET = relay;
export const HEAD = relay;
export const POST = relay;
export const PUT = relay;
export const PATCH = relay;
export const DELETE = relay;
export const OPTIONS = relay;
