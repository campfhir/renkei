/**
 * invariant: a click on an OS banner lands here (public/sw.js). The row is
 * marked read, since tapping is reading, the same rule the notifications page
 * applies. The browser is then sent to the source application when the row
 * links to one and the person has "open in the source application" on (their
 * default), else to the thing's place in Renkei (lib/notifications/targets.ts).
 *
 * why: a GET on purpose. A banner click is a top-level navigation, not a fetch
 * the worker makes, so the session cookie rides along and a signed-out browser
 * is sent to sign in and back here.
 *
 * security: strictly the caller's own row. A borrowed id from someone else's
 * feed is a 404.
 *
 * why: the preference is read at click time, not send time: the push carried
 * only a hint for the worker about how to open the URL.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { getNotificationPrefs } from '@renkei/user-prefs';
import { isWebUrl } from '@renkei/notifications';
import { getSessionFromRequest } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { isUuid } from '@/lib/uuid';
import { notificationTarget } from '@/lib/notifications/targets';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ notificationId: string }> }
): Promise<Response> {
  const { notificationId } = await params;

  // why: `request.url` is this Next server's own idea of the request, which
  // behind a reverse proxy is routinely `http://localhost:<port>`, not the
  // public address. Building a redirect from it sent every relative target (the
  // sign-in bounce, and any notification whose row resolves in-app rather than
  // to the provider's own link) to that unreachable internal address. Every
  // other route that builds an absolute redirect resolves it through
  // `getOrigin`.
  const originResult = await getOrigin(request);
  if (!originResult.ok) {
    logger.error(
      'Someone tapped a notification banner, but the app origin could not be resolved; they saw a config error instead of being sent on: {error}',
      {
        component: 'api/notifications/open',
        notificationId,
        error: originResult.err.message ?? originResult.err.type,
      }
    );
    return NextResponse.json({ error: 'Config error' }, { status: 500 });
  }
  const origin = originResult.val;

  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.redirect(new URL(signInUrl(request.nextUrl.pathname), origin));
  }
  if (!isUuid(notificationId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const store = getDataStore().notifications;
  const row = await store.find(session.subject, notificationId);
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  await store.mark(session.subject, { ids: [row.id] }, { unread: false });

  const prefs = await getNotificationPrefs(session.subject, { fresh: true });
  const target = notificationTarget(
    {
      kind: row.kind,
      refUrl: row.refUrl,
      agentId: row.agentId,
      runId: row.runId,
      meta: row.meta ?? null,
    },
    prefs.openInSourceApp
  );

  if (!target.external || isWebUrl(target.url)) {
    return NextResponse.redirect(new URL(target.url, origin), 302);
  }
  // vendor: a custom scheme (webexteams://…) is not something every browser
  // follows a redirect into. A page that navigates itself is, and it leaves a
  // way back for a machine with no such application installed.
  return new NextResponse(openerPage(target.url, `/notifications`), {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function openerPage(target: string, fallback: string): string {
  const safeTarget = escapeHtml(target);
  const safeFallback = escapeHtml(fallback);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Opening…</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; padding: 3rem 1.5rem; color: #374151; background: #fff; }
  a { color: #2563eb; }
  @media (prefers-color-scheme: dark) { body { color: #d1d5db; background: #030712; } }
</style>
</head>
<body>
<p>Opening it in its application…</p>
<p>If nothing happened, <a href="${safeTarget}">open it</a> — or go <a href="${safeFallback}">back to your notifications</a>.</p>
<script>location.replace(${JSON.stringify(target)});</script>
</body>
</html>
`;
}
