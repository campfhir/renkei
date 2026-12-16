/**
 * vendor: a leading-slash path in `new URL(path, base)` replaces the base's
 * path. The OpenID Connect Discovery spec appends instead:
 * `{issuer}/.well-known/openid-configuration`.
 *
 * why: every call site used to build this with `new
 * URL('/.well-known/openid-configuration', issuer)`. For a path-less issuer the
 * two spellings agree, which is why this survived; for an Entra issuer like
 * `https://login.microsoftonline.com/{tenant}/v2.0` it silently dropped the
 * tenant segment, discovery answered with an empty body, and sign-in limped
 * along on hardcoded fallbacks.
 */
export function oidcDiscoveryUrl(issuer: string): string {
  return `${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`;
}
