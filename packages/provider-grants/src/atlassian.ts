/**
 * why: everything Atlassian-specific about token refresh lives here, so the
 * generic lifecycle does not know that the endpoint is auth.atlassian.com. The
 * first adapter, and the template for the next.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { ProviderAdapter, RefreshedTokens, RefreshError } from './types';
import { causeOf, oauthErrorSuffix } from './oauth-error';
import { asRecord } from '@renkei/guards';

export const ATLASSIAN = 'atlassian';
/**
 * vendor: Atlassian enforces every documented granular scope per endpoint while
 * its CDN answers 414 to consent URLs past about 3.1k characters, so the full
 * scope union cannot fit one app's authorize URL. JSM and Ops scopes live on
 * this second app ("Renkei JSM") and its own grant.
 */
export const ATLASSIAN_JSM = 'atlassian-jsm';
/**
 * why: a third app ("Renkei Confluence") on its own grant. Unlike JSM, which is
 * the same Jira site's API, Confluence is a separate product with its own
 * gateway path. It shares the adapter and OAuth mechanics, not Jira's context
 * fields.
 */
export const ATLASSIAN_CONFLUENCE = 'atlassian-confluence';
/**
 * vendor: the Plans and Forms APIs accept only classic scopes
 * (manage:jira-configuration and friends), and one Atlassian app cannot mix
 * classic with the granular scopes the Jira app carries. Hence a fourth 3LO app
 * ("Renkei Jira Admin") on its own grant, which only Jira admins ever grant.
 */
export const ATLASSIAN_ADMIN = 'atlassian-admin';
/**
 * vendor: Automation rules are the one Atlassian API that refuses every OAuth
 * app, so this is not an app at all: it is the person's own Atlassian API
 * token, stored as a grant beside their Jira Administration one. Saved and
 * removed from the Jira Administration card
 * (apps/web/app/api/atlassian-admin/token).
 *
 * security: the delegate attaches it as HTTP Basic (email:token) rather than a
 * bearer, never refreshes it, and lets it reach api.atlassian.com only.
 */
export const ATLASSIAN_ADMIN_TOKEN = 'atlassian-admin-token';

const TOKEN_ENDPOINT = 'https://auth.atlassian.com/oauth/token';

/**
 * why: read defensively. The `metadata` jsonb is provider-shaped, so nothing in
 * the schema guarantees these keys are present on a given row.
 */
export function readAtlassianMetadata(metadata: Record<string, unknown>): {
  cloudId: string;
  siteUrl: string;
} {
  return {
    cloudId: typeof metadata.cloudId === 'string' ? metadata.cloudId : '',
    siteUrl: typeof metadata.siteUrl === 'string' ? metadata.siteUrl : '',
  };
}

/**
 * invariant: `email` is whose token it is, the Basic username. The site is the
 * one it was saved for.
 */
export function readAtlassianTokenMetadata(metadata: Record<string, unknown>): {
  email: string;
  cloudId: string;
  siteUrl: string;
} {
  return {
    email: typeof metadata.email === 'string' ? metadata.email : '',
    ...readAtlassianMetadata(metadata),
  };
}

export class AtlassianAdapter implements ProviderAdapter {
  // vendor: client_secret is required for the refresh_token grant, as for the
  // initial code exchange. Omitting it yields 401 access_denied /
  // "Unauthorized".
  //
  // why: the provider key is a parameter because every 3LO Atlassian app
  // (ATLASSIAN, ATLASSIAN_JSM, ATLASSIAN_CONFLUENCE, ATLASSIAN_ADMIN) refreshes
  // identically. Only the rows differ.
  constructor(
    private readonly clientSecret: string,
    readonly provider: string = ATLASSIAN
  ) {}

  async refreshTokens(
    clientId: string,
    refreshToken: string
  ): Promise<Result<RefreshedTokens, RefreshError>> {
    if (!this.clientSecret) {
      return err('REFRESH_FAILED' as const, {
        message: 'ATLASSIAN_CLIENT_SECRET is not configured',
      });
    }

    let response: Response;
    try {
      response = await fetch(TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          client_id: clientId,
          client_secret: this.clientSecret,
          refresh_token: refreshToken,
        }),
        // why: a stalled token endpoint must not hang the caller's whole
        // request path. Every connector client aborts at 15s, so refresh does
        // too.
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return err('REFRESH_FAILED' as const, {
        message: timedOut
          ? 'token endpoint timed out after 15000ms'
          : `token endpoint unreachable: ${causeOf(error)}`,
      });
    }

    if (!response.ok) {
      const body: unknown = await response.json().catch(() => ({}));
      const record = asRecord(body);
      // invariant: only invalid_grant means the refresh token is dead. Every
      // other failure (client auth, network, 5xx) is ours to fix, and reporting
      // it as revoked would make the orchestrator destroy a working grant.
      if (record.error === 'invalid_grant') {
        return err('GRANT_REVOKED' as const);
      }
      return err('REFRESH_FAILED' as const, {
        message: `token endpoint returned ${response.status}${oauthErrorSuffix(record)}`,
      });
    }

    const data: unknown = await response.json().catch(() => null);
    const record = asRecord(data);
    const accessToken = record.access_token;
    const refreshedToken = record.refresh_token;
    if (typeof accessToken !== 'string' || typeof refreshedToken !== 'string') {
      return err('REFRESH_FAILED' as const, {
        message: 'token response missing access_token or refresh_token',
      });
    }
    const expiresIn = typeof record.expires_in === 'number' ? record.expires_in : 3600;

    return ok({
      accessToken,
      refreshToken: refreshedToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    });
  }
}
