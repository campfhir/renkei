import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { PATHNAME_HEADER } from '@/lib/return-path';
import { hasMalformedUuidSegment } from '@/lib/uuid';
import { loggableQuery } from '@/lib/request-log-redaction';
import { withoutTrailingSlash } from '@/lib/trailing-slash';

/**
 * why: health checks, Next internals, and log shipping never log. The health
 * probe arrives every ~30 seconds forever, and every shipped batch hitting
 * /api/logs would add a proxy row about the act of delivering log rows.
 * A log stream that is mostly heartbeat is a log stream nobody reads.
 */
function isNoiseRoute(pathname: string): boolean {
  return (
    pathname === '/api/health' || pathname.startsWith('/api/logs') || pathname.startsWith('/_next/')
  );
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  try {
    // why: no auth gate lives here. The page tree is keyed by slug, and a slug
    // cannot be resolved to the tenant id that names the session cookie
    // without the database, which the proxy runs before. The tenant layout
    // makes that decision instead, before any HTML streams, and every
    // /[slug] page guards itself again for the navigations a layout never
    // sees.
    if (!isNoiseRoute(pathname)) {
      logger.verbose('{method} {pathname}', {
        component: 'web/proxy',
        method: request.method,
        pathname,
        // security: never a webhook's query (it is the credential), and never the
        // value of a credential-shaped parameter anywhere else
        // (lib/request-log-redaction.ts).
        query: loggableQuery(pathname, request.nextUrl.search),
        userAgent: request.headers.get('user-agent') ?? undefined,
        referer: request.headers.get('referer') ?? undefined,
        // security: the client address as claimed by the reverse proxy's headers,
        // for observability only, never a trust decision.
        ip: request.headers.get('x-forwarded-for') ?? request.headers.get('x-real-ip') ?? undefined,
      });
    }
    // why: a uuid-keyed API path with a malformed id is usually a pasted URL
    // that picked up trailing punctuation from an autolinker. Postgres would
    // answer the cast with a 22P02 and the route would 500; it is a 404.
    if (hasMalformedUuidSegment(pathname)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    // why: Next's own trailing-slash redirect is off (next.config.ts) so that a
    // preview's address keeps its slash; every other path loses it here.
    const slashless = withoutTrailingSlash(pathname);
    if (slashless) {
      return NextResponse.redirect(
        new URL(`${slashless}${request.nextUrl.search}`, request.url),
        308
      );
    }
    // why: the layout that gates signed-out visitors needs to know where they
    // were going, and a layout is never told. Path and query ride along on
    // a request header; the layout treats it as the sign-in return URL
    // (lib/return-path.ts).
    //
    // security: always set, never merged. A header the client sent under this
    // name is overwritten, not honoured.
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(PATHNAME_HEADER, `${pathname}${request.nextUrl.search}`);
    return NextResponse.next({ request: { headers: requestHeaders } });
  } catch (error) {
    logger.error(
      'the request proxy threw on {method} {pathname}; the request was passed on to the app unchanged: {error}',
      {
        component: 'web/proxy',
        error: error instanceof Error ? error.message : String(error),
        method: request.method,
        pathname,
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return NextResponse.next();
  }
}

/**
 * why: every path but Next's static files, and but the parts of an upload
 * (`/api/uploads/{id}/parts/{n}`, and an upload slot's,
 * `/api/upload/{slot}/parts/{n}`): Next holds the whole body of a request
 * the proxy runs on in memory, and a part is up to 100 MiB sent several
 * at a time. A part's route checks its own ids, and what was uploaded is
 * logged when the upload starts and completes (lib/uploads/uploads.ts).
 */
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|api/uploads/[^/]+/parts/|api/upload/[^/]+/parts/).*)',
  ],
};
