/**
 * vendor: a GitHub App's permissions are fixed on the app's own registration
 * (contents, pull_requests, actions, metadata, …), and the authorize URL has no
 * `scope` parameter at all. The token always carries whatever the App was
 * configured with, so any narrowing a person does in Renkei's own picker is
 * enforced on our side and never sent to GitHub (apps/web/lib/github-scopes.ts
 * and narrowedScopes).
 *
 * vendor: user-to-server tokens expire (8h by default for every App created
 * since GitHub's 2022 rollout) and always come with a refresh token (about 6
 * months). Unlike classic non-expiring OAuth Apps, refreshing is not optional.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { ProviderAdapter, RefreshedTokens, RefreshError } from './types';
import { causeOf, oauthErrorSuffix } from './oauth-error';
import { asRecord } from '@renkei/guards';

export const GITHUB = 'github';

const TOKEN_ENDPOINT = 'https://github.com/login/oauth/access_token';

export class GitHubAdapter implements ProviderAdapter {
  readonly provider = GITHUB;

  constructor(private readonly clientSecret: string) {}

  async refreshTokens(
    clientId: string,
    refreshToken: string
  ): Promise<Result<RefreshedTokens, RefreshError>> {
    if (!this.clientSecret) {
      return err('REFRESH_FAILED' as const, {
        message: 'GitHub client secret is not configured',
      });
    }

    let response: Response;
    try {
      response = await fetch(TOKEN_ENDPOINT, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: clientId,
          client_secret: this.clientSecret,
        }),
        // why: bounded like every connector client. A stalled token endpoint
        // must not hang the caller's whole request path.
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return err('REFRESH_FAILED' as const, {
        message: timedOut
          ? 'github.com token endpoint timed out after 15000ms'
          : `Could not reach github.com: ${causeOf(error)}`,
      });
    }

    // vendor: GitHub answers a bad or expired refresh token with HTTP 200 and
    // an {error: "bad_refresh_token"} body, not a 4xx status. The body is
    // checked before response.ok, which would read this as success.
    const data: unknown = await response.json().catch(() => null);
    const record = asRecord(data);
    if (typeof record.error === 'string' && record.error) {
      // invariant: "bad_refresh_token" is the one signal the refresh token is
      // dead. A client or app-level error (bad_verification_code,
      // incorrect_client_credentials, …) is ours to fix, not the grant's.
      if (record.error === 'bad_refresh_token') {
        return err('GRANT_REVOKED' as const);
      }
      return err('REFRESH_FAILED' as const, {
        message: `GitHub token refresh failed${oauthErrorSuffix(record)}`,
      });
    }
    if (!response.ok) {
      return err('REFRESH_FAILED' as const, {
        message: `GitHub token refresh failed (${response.status})${oauthErrorSuffix(record)}`,
      });
    }

    const accessToken = typeof record.access_token === 'string' ? record.access_token : null;
    if (!accessToken) {
      return err('REFRESH_FAILED' as const, { message: 'Token response missing access_token' });
    }
    const expiresIn = typeof record.expires_in === 'number' ? record.expires_in : 28_800;

    return ok({
      accessToken,
      // vendor: GitHub rotates the refresh token on every refresh. The spent
      // one stands in only if the response omitted the new one.
      refreshToken:
        typeof record.refresh_token === 'string' && record.refresh_token
          ? record.refresh_token
          : refreshToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    });
  }
}

/** invariant: `login` is the one the web UI shows and API paths accept. */
export function readGitHubMetadata(metadata: Record<string, unknown>): {
  login: string;
} {
  return {
    login: typeof metadata.login === 'string' ? metadata.login : '',
  };
}
