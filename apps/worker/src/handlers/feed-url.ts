import { getPublicBaseUrl } from '@renkei/settings';

/** invariant: null when the deployment has no PUBLIC_BASE_URL. */
function appUrl(): string | null {
  return getPublicBaseUrl() || null;
}

/**
 * invariant: null when the deployment does not know its address; the caller
 * then words its confirmation without a link.
 */
export async function cardsFeedUrl(): Promise<string | null> {
  // why: the app root is the feed. `/home` still redirects there, but linking
  // through a redirect for every card confirmation is a wasted hop.
  return appUrl();
}

/**
 * why: the deployment's base URL is where someone with no Renkei account
 * signs in. Visiting it while signed out is what creates the identities row
 * (apps/web/lib/identity.ts) the ambient handler checks for on the next
 * message.
 *
 * invariant: null on the same condition as cardsFeedUrl.
 */
export async function registrationUrl(): Promise<string | null> {
  return appUrl();
}
