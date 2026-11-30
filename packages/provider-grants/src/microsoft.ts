/**
 * The Microsoft (Entra ID) implementation of ProviderAdapter.
 *
 * Refresh goes to the tenant-scoped v2.0 token endpoint — single-tenant app
 * registrations reject the `common` authority, so the directory (tenant) id
 * is part of the adapter's configuration, not of the per-grant row. Unlike
 * Atlassian, the endpoint speaks form-encoding, and unlike WebEx, Microsoft
 * ROTATES the refresh token on every use: the new one must be persisted or
 * the grant dies at the next refresh.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { ProviderAdapter, RefreshedTokens, RefreshError } from './types';
import { causeOf, oauthErrorSuffix } from './oauth-error';
import { asRecord } from '@renkei/guards';

export const MICROSOFT = 'microsoft';
/**
 * A second Entra app registration ("Renkei Entra Developer"): application
 * provisioning — app registrations, enterprise applications, app roles and
 * who is assigned to them — on its own grant, the jira-admin/onbase-admin
 * arrangement. Its delegated permissions (Application.ReadWrite.All,
 * AppRoleAssignment.ReadWrite.All) are directory-wide and admin-consented,
 * far too much to ride the everyday Microsoft 365 grant, so an org admin
 * can switch it off or limit its audience without touching anyone's mail.
 * Same token endpoint and refresh mechanics; only the rows differ.
 */
export const ENTRA_DEVELOPER = 'entra-developer';
/**
 * A third Entra app registration ("Renkei Microsoft Fabric"): the Fabric
 * REST API (api.fabric.microsoft.com) as the person — workspaces,
 * notebooks, data pipelines, lakehouses. Entra mints one token per
 * resource, so a Fabric token can never also carry Graph scopes: it is
 * its own grant by necessity, not just by policy. Same token endpoint
 * and refresh mechanics as the other two.
 */
export const FABRIC = 'fabric';
/**
 * A fourth Entra app registration ("Renkei Power BI"): the Power BI REST
 * API (api.powerbi.com) as the person — reports, dashboards, apps and the
 * semantic models behind them. Its own resource in Entra too
 * (https://analysis.windows.net/powerbi/api), so its own grant, and one an
 * org admin can keep to the people who read reports without offering
 * them Fabric's notebooks and pipelines.
 */
export const POWERBI = 'powerbi';

export class MicrosoftAdapter implements ProviderAdapter {
  // The provider key is a parameter because every Entra app registration
  // (MICROSOFT, ENTRA_DEVELOPER) refreshes identically — only the rows
  // differ, the AtlassianAdapter arrangement.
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
          // Bounded like every connector client: a stalled token endpoint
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
      // Only invalid_grant means the refresh token is genuinely dead (revoked,
      // expired, or family-invalidated). Everything else — invalid_client,
      // consent errors, 5xx — is ours to fix; reporting it as revoked would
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
      // Microsoft rotates refresh tokens: the response carries the successor
      // and the old one is invalidated. Persist the new one; fall back to the
      // old only if the response omits it (spec-legal, rare in practice).
      refreshToken:
        typeof record.refresh_token === 'string' && record.refresh_token
          ? record.refresh_token
          : refreshToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    });
  }
}
