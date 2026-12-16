/**
 * why: two adapters, one per Hyland connector (RENKEI.md Decision #9). The
 * Document Management API and the Administration API are separate OAuth clients
 * on the customer's Hyland IdP, connected and revoked independently, as Jira,
 * JSM, Confluence and Bitbucket are four separate Atlassian connectors.
 *
 * security: the web process never dials the customer-hosted Hyland IdP. Every
 * request to it goes through the OnBase egress worker, so these adapters do no
 * HTTP of their own: the caller constructs one with a refresh closure that
 * speaks to the worker, and the adapter only fits that closure into the generic
 * grant lifecycle (locking, revoked-grant cleanup, rotation storage).
 *
 * security: the `clientId` parameter is unused. The worker resolves the
 * tenant's stored IdP registration (issuer, client id, optional secret) itself,
 * so a caller cannot point the refresh at a different client.
 */

import type { Result } from '@campfhir/safe-functions/types';
import type { ProviderAdapter, RefreshedTokens, RefreshError } from './types';

/**
 * invariant: the Document Management API connector: search, read, file
 * documents.
 */
export const ONBASE = 'onbase';
/**
 * invariant: the Administration API connector: document types, keyword types,
 * etc.
 */
export const ONBASE_ADMIN = 'onbase-admin';

export type OnBaseRefresh = (
  refreshToken: string
) => Promise<Result<RefreshedTokens, RefreshError>>;

export class OnBaseAdapter implements ProviderAdapter {
  readonly provider = ONBASE;

  constructor(private readonly refresh: OnBaseRefresh) {}

  refreshTokens(
    _clientId: string,
    refreshToken: string
  ): Promise<Result<RefreshedTokens, RefreshError>> {
    return this.refresh(refreshToken);
  }
}

export class OnBaseAdminAdapter implements ProviderAdapter {
  readonly provider = ONBASE_ADMIN;

  constructor(private readonly refresh: OnBaseRefresh) {}

  refreshTokens(
    _clientId: string,
    refreshToken: string
  ): Promise<Result<RefreshedTokens, RefreshError>> {
    return this.refresh(refreshToken);
  }
}
