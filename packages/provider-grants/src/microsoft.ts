/**
 * vendor: single-tenant app registrations reject the `common` authority, so
 * refresh goes to the tenant-scoped v2.0 token endpoint and the directory
 * (tenant) id is part of the adapter's configuration, not of the per-grant row.
 * Unlike Atlassian, the endpoint speaks form-encoding. Unlike WebEx, Microsoft
 * rotates the refresh token on every use: the new one must be persisted or the
 * grant dies at the next refresh.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { ProviderAdapter, RefreshedTokens, RefreshError } from './types';
import { causeOf, oauthErrorSuffix } from './oauth-error';
import { asRecord } from '@renkei/guards';

export const MICROSOFT = 'microsoft';
/**
 * security: a second Entra app registration ("Renkei Entra Developer") for
 * application provisioning: app registrations, enterprise applications, app
 * roles and who is assigned to them. Its delegated permissions
 * (Application.ReadWrite.All, AppRoleAssignment.ReadWrite.All) are
 * directory-wide and admin-consented, far too much to ride the everyday
 * Microsoft 365 grant. On its own grant, an org admin can switch it off or
 * limit its audience without touching anyone's mail. The token endpoint and
 * refresh mechanics are the same; only the rows differ.
 */
export const ENTRA_DEVELOPER = 'entra-developer';
/**
 * vendor: Entra mints one token per resource, so a token for the Fabric REST
 * API (api.fabric.microsoft.com) can never also carry Graph scopes. This third
 * app registration ("Renkei Microsoft Fabric") is its own grant by necessity,
 * not just by policy.
 */
export const FABRIC = 'fabric';
/**
 * vendor: the Power BI REST API (api.powerbi.com) is its own resource in Entra
 * too (https://analysis.windows.net/powerbi/api), so this fourth app
 * registration ("Renkei Power BI") is its own grant.
 *
 * why: an org admin can keep it to the people who read reports without offering
 * them Fabric's notebooks and pipelines.
 */
export const POWERBI = 'powerbi';

export class MicrosoftAdapter implements ProviderAdapter {
  // why: the provider key is a parameter because every Entra app registration
  // (MICROSOFT, ENTRA_DEVELOPER) refreshes identically. Only the rows differ,
  // as with AtlassianAdapter.
  constructor(
    private readonly clientSecret: string,
    private readonly directoryTenantId: string,
    readonly provider: string = MICROSOFT
  ) {}

  async refreshTokens(
    clientId: string,
    refreshToken: string
  ): Promise<Result<RefreshedTokens, RefreshError>> {
    if (!this.clientSecret) {
      return err('REFRESH_FAILED' as const, {
        message: 'Microsoft client secret is not configured',
      });
    }
    if (!this.directoryTenantId) {
      return err('REFRESH_FAILED' as const, {
        message: 'Microsoft directory (tenant) id is not configured',
      });
    }

    let response: Response;
    try {
      response = await fetch(
        `https://login.microsoftonline.com/${this.directoryTenantId}/oauth2/v2.0/token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            client_id: clientId,
            client_secret: this.clientSecret,
            refresh_token: refreshToken,
          }),
          // why: bounded like every connector client. A stalled token endpoint
          // must not hang the caller's whole request path.
          signal: AbortSignal.timeout(15_000),
        }
      );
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
      // invariant: only invalid_grant means the refresh token is dead (revoked,
      // expired, or family-invalidated). Everything else (invalid_client,
      // consent errors, 5xx) is ours to fix, and reporting it as revoked would
      // make the orchestrator destroy a working grant.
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
    if (typeof accessToken !== 'string' || !accessToken) {
      return err('REFRESH_FAILED' as const, {
        message: 'token response missing access_token',
      });
    }
    const expiresIn = typeof record.expires_in === 'number' ? record.expires_in : 3600;

    return ok({
      accessToken,
      // vendor: Microsoft rotates refresh tokens. The response carries the
      // successor and the old one is invalidated. The old one stands in only if
      // the response omits it (spec-legal, rare in practice).
      refreshToken:
        typeof record.refresh_token === 'string' && record.refresh_token
          ? record.refresh_token
          : refreshToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    });
  }
}
