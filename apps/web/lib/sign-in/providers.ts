/**
 * The ways a person can sign in.
 *
 * Each is a row of sign_in_providers. `organization` is the organization's
 * own identity provider: the one with an address of its own, the only one
 * that gives roles and groups, and the one whose every account is a
 * person. Beside it the organization may offer Microsoft, Google and
 * GitHub accounts; a sign-in through one of those is a person only when a
 * login row says which (lib/sign-in/logins.ts).
 *
 * Microsoft and Google speak OpenID Connect; GitHub is plain OAuth, with
 * the account read from its API.
 */

export const ORGANIZATION_PROVIDER = 'organization';

export const EXTERNAL_PROVIDERS = ['microsoft', 'google', 'github'] as const;
export type ExternalProvider = (typeof EXTERNAL_PROVIDERS)[number];

export function isExternalProvider(value: string): value is ExternalProvider {
  return EXTERNAL_PROVIDERS.some((provider) => provider === value);
}

/**
 * A password Renkei keeps itself. It has no registration to make, only a
 * switch, and is never enough alone: lib/sign-in/password/.
 */
export const PASSWORD_PROVIDER = 'password';
/** Who vouches for a password login: this deployment. */
export const PASSWORD_ISSUER = 'renkei';

/** Every provider a person may sign in through, in the order they are offered. */
export const SIGN_IN_PROVIDERS = [ORGANIZATION_PROVIDER, ...EXTERNAL_PROVIDERS] as const;
export type SignInProvider = (typeof SIGN_IN_PROVIDERS)[number];

export function isSignInProvider(value: string): value is SignInProvider {
  return SIGN_IN_PROVIDERS.some((provider) => provider === value);
}

export const PROVIDER_LABELS: Record<SignInProvider, string> = {
  organization: 'Your organization',
  microsoft: 'Microsoft',
  google: 'Google',
  github: 'GitHub',
};

/** What a pending round trip is filed under, so a connector's state never finishes a sign-in. */
export function pendingProviderFor(provider: ExternalProvider): string {
  return `sign-in:${provider}`;
}

const MICROSOFT_LOGIN = 'https://login.microsoftonline.com';
const GOOGLE_ISSUER = 'https://accounts.google.com';
export const GITHUB_ISSUER = 'https://github.com';

const TENANT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OidcVendor {
  /** Where the discovery document is. */
  discoveryIssuer: string;
  scope: string;
  /**
   * The issuer this token must name, worked out from its own claims, or
   * null when the claims cannot name one. Microsoft signs for every tenant
   * from one endpoint, and each tenant is an issuer of its own.
   */
  issuerFor(claims: Record<string, unknown>): string | null;
}

export const OIDC_VENDORS: Record<Exclude<ExternalProvider, 'github'>, OidcVendor> = {
  microsoft: {
    // Work, school and personal accounts alike.
    discoveryIssuer: `${MICROSOFT_LOGIN}/common/v2.0`,
    scope: 'openid profile email',
    issuerFor: (claims) =>
      typeof claims.tid === 'string' && TENANT_ID.test(claims.tid)
        ? `${MICROSOFT_LOGIN}/${claims.tid.toLowerCase()}/v2.0`
        : null,
  },
  google: {
    discoveryIssuer: GOOGLE_ISSUER,
    scope: 'openid profile email',
    issuerFor: () => GOOGLE_ISSUER,
  },
};

export const GITHUB_OAUTH = {
  authorizeUrl: `${GITHUB_ISSUER}/login/oauth/authorize`,
  tokenUrl: `${GITHUB_ISSUER}/login/oauth/access_token`,
  scope: 'read:user user:email',
} as const;

/** The address a provider sends the browser back to; what the organization registers with it. */
export function callbackPath(provider: ExternalProvider): string {
  return `/api/auth/sign-in/${provider}/callback`;
}
