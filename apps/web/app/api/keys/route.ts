/**
 * security: strictly the caller's own; the subject comes from the session.
 *
 * why: read by the KeyGuard on every page and by the preferences section, so
 * it answers everything the browser needs about the key in one call
 * (docs/delegate-key-design.md).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { keyStatusView } from '@/lib/keys/status';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const view = await keyStatusView(ready.context.session);
  if (!view) {
    logger.error(
      '{actor} opened a page, but their encryption key status could not be read; the key guard showed a database error',
      {
        component: 'api/keys',
        ...who(ready.context.session),
      }
    );
    return jsonError(500, 'database', 'Database unavailable');
  }
  return NextResponse.json(view, { headers: { 'cache-control': 'no-store' } });
}
