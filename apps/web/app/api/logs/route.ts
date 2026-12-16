import { getLogShipping } from '@/lib/log-ingest';
import { logger } from '@/lib/logger';

/**
 * security: auth is the shared LOG_SHIP_API_KEY bearer gate. Only verified
 * records land in the logs table, under the shipper's own application and
 * version.
 */
export async function POST(request: Request): Promise<Response> {
  const shipping = await getLogShipping();
  if (!shipping) return new Response(null, { status: 503 });

  const response = await shipping.ingest(request);
  if (response.status === 401) {
    logger.warn(
      'A log shipper sent a batch with a bad or missing API key; the batch was refused (401) and nothing was stored',
      {
        component: 'web/log-ingest',
        ip: request.headers.get('x-forwarded-for') ?? undefined,
      }
    );
  }
  return response;
}
