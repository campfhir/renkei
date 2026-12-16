import { getLogShipping } from '@/lib/log-ingest';
import { logger } from '@/lib/logger';

/**
 * invariant: the path is the HttpAdapter's default guess
 * (`<endpoint>/register`).
 *
 * security: registration is trust-on-first-use, so it sits behind the same
 * bearer gate as ingest, plus bored-logs' key pinning: a registered clientId
 * can only re-register with the key it already holds (409 otherwise).
 */
export async function POST(request: Request): Promise<Response> {
  const shipping = await getLogShipping();
  if (!shipping) return new Response(null, { status: 503 });

  const response = await shipping.register(request);
  if (response.status === 401) {
    logger.warn(
      'A log shipper tried to register its signing key with a bad or missing API key; the registration was refused (401)',
      {
        component: 'web/log-ingest',
        ip: request.headers.get('x-forwarded-for') ?? undefined,
      }
    );
  }
  return response;
}
