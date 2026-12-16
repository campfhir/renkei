/**
 * vendor: Bitbucket sits in the Atlassian family in the UI, but its OAuth is
 * its own system, not the 3LO platform. Consumers live on bitbucket.org, the
 * token endpoint authenticates the app with HTTP Basic (like Zoom, unlike
 * Atlassian's JSON body), the body is form-encoded, and access tokens are
 * short-lived (about 2h) with long-lived refresh tokens.
 *
 * vendor: scopes are fixed on the consumer and the authorize step cannot narrow
 * them. The token response's `scopes` field is the granted set, and any user
 * narrowing lives in requested_scopes, the requested ∩ granted arrangement Zoom
 * uses.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { ProviderAdapter, RefreshedTokens, RefreshError } from './types';
import { causeOf, oauthErrorSuffix } from './oauth-error';
import { asRecord } from '@renkei/guards';

export const ATLASSIAN_BITBUCKET = 'atlassian-bitbucket';

const TOKEN_ENDPOINT = 'https://bitbucket.org/site/oauth2/access_token';

export class BitbucketAdapter implements ProviderAdapter {
  readonly provider = ATLASSIAN_BITBUCKET;

  constructor(private readonly clientSecret: string) {}

  async refreshTokens(
    clientId: string,
    refreshToken: string
  ): Promise<Result<RefreshedTokens, RefreshError>> {
    if (!this.clientSecret) {
      return err('REFRESH_FAILED' as const, {
        message: 'Bitbucket client secret is not configured',
      });
    }

    let response: Response;
    try {
      response = await fetch(TOKEN_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${clientId}:${this.clientSecret}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        }),
        // why: bounded like every connector client. A stalled token endpoint
        // must not hang the caller's whole request path.
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return err('REFRESH_FAILED' as const, {
        message: timedOut
          ? 'bitbucket.org token endpoint timed out after 15000ms'
          : `Could not reach bitbucket.org: ${causeOf(error)}`,
      });
    }

    if (!response.ok) {
      const body: unknown = await response.json().catch(() => ({}));
      const record = asRecord(body);
      // invariant: only an explicit invalid_grant means the refresh token is
      // dead, the one signal on which the lifecycle may delete the grant.
      // Everything else (client auth, network, 5xx) is ours to fix.
      if (record.error === 'invalid_grant') {
        return err('GRANT_REVOKED' as const);
      }
      return err('REFRESH_FAILED' as const, {
        message: `Bitbucket token refresh failed (${response.status})${oauthErrorSuffix(record)}`,
      });
    }

    const data: unknown = await response.json().catch(() => null);
    if (typeof data !== 'object' || data === null) {
      return err('REFRESH_FAILED' as const, { message: 'Malformed token response' });
    }
    const record: Record<string, unknown> = { ...data };
    const accessToken = typeof record.access_token === 'string' ? record.access_token : null;
    if (!accessToken) {
      return err('REFRESH_FAILED' as const, { message: 'Token response missing access_token' });
    }

    const expiresIn = typeof record.expires_in === 'number' ? record.expires_in : 7200;
    return ok({
      accessToken,
      // vendor: Bitbucket usually echoes the same refresh token back. The
      // stored one stands in when the response omits it.
      refreshToken:
        typeof record.refresh_token === 'string' && record.refresh_token
          ? record.refresh_token
          : refreshToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    });
  }
}

/**
 * invariant: `username` is the one the web UI shows and API paths accept.
 *
 * why: read defensively. The `metadata` jsonb is provider-shaped and nothing
 * guarantees the keys.
 */
export function readBitbucketMetadata(metadata: Record<string, unknown>): {
  username: string;
} {
  return {
    username: typeof metadata.username === 'string' ? metadata.username : '',
  };
}
