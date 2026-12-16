/**
 * vendor: a host's tokens name a repository their own way: GitHub's
 * `owner/name`, lower case; Bitbucket's repository UUID, without braces.
 *
 * invariant: one key a space; a deploy step's report finds its space by it.
 */

export interface CiRepoKeyStore {
  /** invariant: replaces what was recorded. */
  set(spaceId: string, host: string, repoKey: string): Promise<void>;
  /** invariant: the last recorded first (ties by space id). */
  spacesFor(host: string, repoKey: string): Promise<string[]>;
}
