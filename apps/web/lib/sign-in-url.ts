/**
 * Where a signed-out browser goes to authenticate.
 *
 * Always this endpoint, never `/`. The home-realm page at `/` starts no flow,
 * and only this route clears a stale session cookie and records where to return
 * to — so linking anywhere else leaves a browser that holds a dead cookie
 * bouncing between "sign in" prompts without ever reaching an identity
 * provider.
 */
export function signInUrl(redirectTo?: string): string {
  const params = new URLSearchParams({});
  if (redirectTo) params.set('redirect', redirectTo);
  return `/api/auth/oidc/login?${params.toString()}`;
}

/**
 * The page a person picks how to sign in on, when the organization offers
 * more than its own provider. The endpoint above sends a browser here by
 * itself when there is a choice to make; `problem` is what went wrong the
 * last time, for the page to say.
 */
export function signInPageUrl(redirectTo?: string, problem?: string): string {
  const params = new URLSearchParams({});
  if (redirectTo) params.set('redirect', redirectTo);
  if (problem) params.set('problem', problem);
  const query = params.toString();
  return query ? `/sign-in?${query}` : '/sign-in';
}

/** The organization's own sign-in, said outright: what the page's first button is. */
export function organizationSignInUrl(redirectTo?: string, fresh = false): string {
  const params = new URLSearchParams({ choice: 'organization' });
  if (redirectTo) params.set('redirect', redirectTo);
  if (fresh) params.set('fresh', '1');
  return `/api/auth/oidc/login?${params.toString()}`;
}

/** Another provider's sign-in start. */
export function providerSignInUrl(provider: string, redirectTo?: string): string {
  const params = new URLSearchParams({});
  if (redirectTo) params.set('redirect', redirectTo);
  const query = params.toString();
  return `/api/auth/sign-in/${provider}${query ? `?${query}` : ''}`;
}
