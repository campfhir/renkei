/**
 * invariant: a slug is lowercase ASCII, the character class the URL segment
 * (and connector-sandbox's REPO_FULL_NAME_PATTERN) accepts.
 *
 * why: pure and dependency-free so the new-space form (client) and the create
 * route (server) share it.
 */
const SLUG_MAX_CHARS = 62;

export function repoSlugFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, SLUG_MAX_CHARS);
}
