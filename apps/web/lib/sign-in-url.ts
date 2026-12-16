/**
 * why: always this endpoint, never `/`. The home-realm page at `/` starts no
 * flow, and only this route clears a stale session cookie and records where
 * to return to. Linking anywhere else leaves a browser that holds a dead
 * cookie bouncing between "sign in" prompts without ever reaching an identity
 * provider.
 */
export function signInUrl(redirectTo?: string): string {
  const params = new URLSearchParams({});
  if (redirectTo) params.set('redirect', redirectTo);
  return `/api/auth/oidc/login?${params.toString()}`;
}
