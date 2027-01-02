/**
 * Signing in again, where a change needs a recent sign-in (roles, how
 * people sign in, the identity provider): the server refuses with this
 * code, and the browser offers the sign-in right there and comes back to
 * the page it was on. Nobody is asked to sign out first.
 */

/** The `code` of a refusal that a fresh sign-in answers. */
export const REAUTHENTICATION_REQUIRED = 'reauthentication_required';

/** What the page hears when a request was refused for want of a recent sign-in. */
export const REAUTHENTICATE_EVENT = 'renkei:reauthenticate';

/** Whether a refusal is one a fresh sign-in answers. */
export function needsReauthentication(status: number, body: unknown): boolean {
  return (
    status === 403 &&
    typeof body === 'object' &&
    body !== null &&
    'code' in body &&
    body.code === REAUTHENTICATION_REQUIRED
  );
}

/**
 * Where the browser goes to sign in again and come back to `returnTo`
 * (a path on this origin). The provider is asked for the person's
 * credentials again, not for a sign-in it still remembers.
 */
export function reauthenticateHref(returnTo: string): string {
  const params = new URLSearchParams({ redirect: returnTo, fresh: '1' });
  return `/api/auth/oidc/login?${params.toString()}`;
}
