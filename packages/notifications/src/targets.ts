/**
 * why: shared by the push payload (decided when the push is sent) and the open
 * route (decided again when the banner is clicked), so the two never disagree
 * about what "the source application" means.
 *
 * invariant: a `ref_url` is either a path on this origin (`/acme/chat/…`, a
 * chat or an agent) or the provider's own link
 * (`https://….atlassian.net/browse/…`, `webexteams://im?space=…`). Anything
 * with a scheme is the provider's. The act receipts that produce these
 * (packages/tool-outcomes) allow only `https:` and `webexteams:`, so there is
 * no third case.
 */
export function isExternalNotificationUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  if (url.startsWith('/')) return false;
  return /^[a-z][a-z0-9+.-]*:/i.test(url);
}

/**
 * vendor: a 302 to a custom scheme (`webexteams://`) is not something every
 * browser follows, so such a link is opened from a page instead.
 */
export function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}
