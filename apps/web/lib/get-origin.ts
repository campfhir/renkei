import { NextRequest } from 'next/server';
import { getPublicBaseUrl } from '@renkei/settings';
import { ok } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';

/**
 * security: PUBLIC_BASE_URL, when set, is authoritative. It is the address
 * registered with every OAuth provider, so nothing derived per request may
 * override it. It is also the only source with no request in hand (server
 * components, the worker).
 *
 * security: X-Forwarded-* headers are not a production source: a header is
 * whatever the client sent, and a route handler has no socket to verify the
 * proxy with. A production web boot refuses to start without PUBLIC_BASE_URL
 * (instrumentation.ts, publicBaseUrlRefusal), so they are read only outside
 * production (a proxy in front of a dev box, the UI suite's server). The
 * request URL comes last, for bare local development, where the browser talks
 * to the app directly and the Host header is its own.
 *
 * why: none of this comes from the database, deliberately. The origin gates the
 * OIDC redirect_uri, so it must resolve before anyone can authenticate: a
 * setting reachable only behind sign-in cannot configure sign-in, and a
 * database row silently vanishes with a database rebuild.
 */
export async function getOrigin(request?: NextRequest): Promise<Result<string, 'CONFIG_ERROR'>> {
  const configured = getPublicBaseUrl();
  if (configured) {
    return ok(configured);
  }

  if (request) {
    const forwardedProto = request.headers.get('x-forwarded-proto');
    const forwardedHost = request.headers.get('x-forwarded-host');
    if (forwardedProto && forwardedHost) {
      return ok(`${forwardedProto}://${forwardedHost}`);
    }
  }

  if (!request) {
    // why: no request to derive from and nothing configured.
    return ok('http://localhost:3000');
  }

  const url = new URL(request.url);
  return ok(`${url.protocol}//${url.host}`);
}
