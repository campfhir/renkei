/**
 * The preview itself: everything under
 * `/api/code/spaces/[spaceId]/previews/[name]/app/` is relayed, as it
 * came, to the preview's server on the sandbox worker and its answer
 * streamed back — for a signed-in member of the space (the session is
 * checked; the session cookie is NOT forwarded). Any method, so a form
 * post and an API call work as well as a page. The same handler serves
 * `/chats/[chatId]/previews/[name]/app/`.
 */

import type { NextRequest } from 'next/server';
import { previewProxyPath, validatePreviewName } from '@renkei/connector-sandbox';
import { jsonError } from '@/lib/chat/route-support';
import { codeSpaceContext } from '@/lib/code/route-access';
import { codeSpaceTarget } from '@/lib/code/scope';
import { previewRelay } from '@/lib/code/previews';
import { hostMemberPath } from '@/lib/code/preview-host';
import { movedToPreviewHost } from '@/lib/code/preview-host-server';

type Params = Promise<{ spaceId: string; chatId?: string; name: string; path?: string[] }>;

async function relay(request: NextRequest, { params }: { params: Params }): Promise<Response> {
  const { spaceId, chatId, name: rawName, path } = await params;
  const ready = await codeSpaceContext(request, spaceId, { chatId });
  if (!ready.ok) return ready.response;
  const name = validatePreviewName(rawName);
  if (!name.ok) return jsonError(404, 'not-found', 'No such preview');
  const moved = await movedToPreviewHost(
    request,
    hostMemberPath({ spaceId, chatId: chatId ?? null, name: name.name }),
    path
  );
  if (moved) return moved;
  return previewRelay(
    request,
    { subject: codeSpaceTarget(spaceId).subject, name: name.name },
    { prefix: previewProxyPath({ spaceId, chatId: chatId ?? null, name: name.name }), path }
  );
}

export const GET = relay;
export const HEAD = relay;
export const POST = relay;
export const PUT = relay;
export const PATCH = relay;
export const DELETE = relay;
export const OPTIONS = relay;
