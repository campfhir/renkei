import { NextRequest, NextResponse } from 'next/server';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';

/**
 * why: this is the document (RFC 9728) the `resource_metadata` parameter of the
 * 401 challenge points at. It previously pointed at the authorization server
 * metadata instead: a client following it looked for `authorization_servers`,
 * found none, and gave up before ever reaching the registration endpoint.
 *
 * invariant: `authorization_servers` is an array of issuer identifier strings,
 * not objects. Each entry must match the `issuer` of the corresponding
 * authorization server metadata exactly, or a client will reject it as a
 * mix-up.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const originResult = await getOrigin(request);
  if (!originResult.ok) {
    logger.error(
      'An MCP client asked for the protected resource metadata, but the app origin could not be resolved; it was answered with a config error: {error}',
      {
        component: 'api/mcp/.well-known/oauth-protected-resource',
        error: originResult.err.message ?? originResult.err.type,
      }
    );
    return NextResponse.json({ error: 'Config error' }, { status: 500 });
  }
  const issuer = `${originResult.val}/api/mcp`;

  return NextResponse.json({
    resource: issuer,
    authorization_servers: [issuer],
    scopes_supported: ['openid', 'profile', 'email'],
    bearer_methods_supported: ['header'],
    resource_documentation: 'https://github.com/campfhir/renkei',
  });
}
