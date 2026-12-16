import type { Result } from '@campfhir/safe-functions/types';

/**
 * invariant: `metadata` is provider-shaped (Atlassian keeps `{cloudId,
 * siteUrl}` there). The generic lifecycle never interprets it, only round-trips
 * it.
 */
export interface ProviderGrant {
  provider: string;
  accountId: string;
  clientId: string;
  displayName: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  /**
   * invariant: what the authorize step, possibly narrowed by the user, asked
   * the provider for.
   */
  requestedScopes: string[];
  /**
   * invariant: what the minted token carries, decoded from its claims. Null for
   * opaque tokens (WebEx): unknown, never assumed equal to the request.
   */
  grantedScopes: string[] | null;
  metadata: Record<string, unknown>;
  /**
   * security: the OIDC subject of the signed-in user who connected this grant.
   * Null only for rows created before grants were owned. Those are unusable and
   * must not be served to a caller, since we cannot tell whose account they
   * are.
   */
  subject: string | null;
}

/**
 * invariant: writes always record an owner. Only reads can surface a legacy
 * unowned row.
 */
export type NewProviderGrant = Omit<ProviderGrant, 'subject' | 'provider'> & { subject: string };

export interface RefreshedTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}

export type RefreshError = 'REFRESH_FAILED' | 'GRANT_REVOKED';

/**
 * why: the seam Decision #9 (RENKEI.md) calls for. Adding a provider means a
 * new adapter and new grant rows; the store, encryption, cross-process locking
 * and revocation handling above it do not change.
 *
 * invariant: `GRANT_REVOKED` must be returned only when the provider says the
 * refresh token itself is dead (e.g. OAuth `invalid_grant`). The orchestrator
 * deletes the grant on that signal, and deleting on a transient failure would
 * destroy a working authorization.
 */
export interface ProviderAdapter {
  /** invariant: the key stored in provider_grants.provider, e.g. 'atlassian'. */
  readonly provider: string;
  refreshTokens(
    clientId: string,
    refreshToken: string
  ): Promise<Result<RefreshedTokens, RefreshError>>;
}

/** invariant: the lifecycle is silent when no logger is given. */
export interface GrantLogger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

export const silentLogger: GrantLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};
