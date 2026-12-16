import { headers } from 'next/headers';
import { getPublicBaseUrl } from '@renkei/settings';

/**
 * why: admin forms show concrete copy-pasteable callback and webhook URLs
 * instead of "this deployment's origin + …". Null when no origin is known,
 * and the forms fall back to abstract phrasing.
 *
 * invariant: resolves in getOrigin's order (lib/get-origin.ts):
 * PUBLIC_BASE_URL when declared, else the trusted reverse proxy's
 * X-Forwarded-* headers.
 */
export async function resolvePublicOrigin(): Promise<string | null> {
  const configured = getPublicBaseUrl();
  if (configured) return configured;
  const requestHeaders = await headers();
  const proto = requestHeaders.get('x-forwarded-proto');
  const host = requestHeaders.get('x-forwarded-host');
  if (proto && host) return `${proto}://${host}`;
  return null;
}
