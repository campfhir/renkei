import { NextRequest, NextResponse } from 'next/server';
import { isRecord } from '@renkei/guards';
import { checkInboundLimit } from '@/lib/inbound-rate-limit';
import { logger } from '@/lib/logger';

/**
 * why: the policy is report-only until its reports say what the real surface
 * is, and a policy that reports nowhere says nothing. lib/security-headers.ts
 * names this route as the `report-uri` and as the `csp` Reporting-Endpoints
 * entry.
 *
 * security: unauthenticated by nature, since the browser sends a report with
 * no credentials. So it reads a bounded body, keeps only the directive and
 * the blocked resource's origin (never a full URL, whose query could carry
 * anything), and is throttled like every other unauthenticated endpoint.
 */

const MAX_BODY_BYTES = 16 * 1024;

/**
 * vendor: a report names some blocked resources by a keyword ("inline",
 * "eval") instead of a URL.
 */
function originOf(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  try {
    return new URL(value).origin;
  } catch {
    return /^[a-z-]{1,24}$/.test(value) ? value : undefined;
  }
}

/**
 * vendor: browsers send two formats, the legacy `{ "csp-report": {…} }` and
 * the Reporting API's `[{ type, body }]`.
 */
function violationsOf(body: unknown): Record<string, unknown>[] {
  if (Array.isArray(body)) {
    return body.flatMap((entry) =>
      isRecord(entry) && entry.type === 'csp-violation' && isRecord(entry.body) ? [entry.body] : []
    );
  }
  if (isRecord(body) && isRecord(body['csp-report'])) return [body['csp-report']];
  return [];
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const verdict = checkInboundLimit('csp-report', request, {
    perClient: { limit: 30, windowMs: 60_000 },
    global: { limit: 300, windowMs: 60_000 },
  });
  if (!verdict.allowed) {
    return new NextResponse(null, {
      status: 429,
      headers: { 'Retry-After': String(verdict.retryAfterSeconds) },
    });
  }

  const raw = await request.text().catch(() => '');
  if (raw.length > 0 && raw.length <= MAX_BODY_BYTES) {
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      body = undefined;
    }
    for (const violation of violationsOf(body).slice(0, 5)) {
      const directive = violation.effectiveDirective ?? violation['effective-directive'];
      const blocked = violation.blockedURL ?? violation['blocked-uri'];
      const document = violation.documentURL ?? violation['document-uri'];
      logger.warn('CSP violation: {directive} blocked {blocked}', {
        component: 'api/csp-report',
        directive: typeof directive === 'string' ? directive.slice(0, 40) : 'unknown',
        blocked: originOf(blocked) ?? 'unknown',
        page: (() => {
          try {
            return typeof document === 'string' ? new URL(document).pathname : undefined;
          } catch {
            return undefined;
          }
        })(),
      });
    }
  }
  return new NextResponse(null, { status: 204 });
}
