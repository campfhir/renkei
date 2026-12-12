/**
 * How a host's tokens name a code space's repository (migration 192):
 * GitHub's `owner/name`, lower case; Bitbucket's repository UUID, without
 * braces. One a space; a deploy step's report finds its space by it.
 */

export interface CiRepoKeyStore {
  /** Record how the host names the space's repository, in place of what was recorded. */
  set(spaceId: string, host: string, repoKey: string): Promise<void>;
  /** The spaces a host's repository reports for, the last recorded first (ties by space id). */
  spacesFor(host: string, repoKey: string): Promise<string[]>;
}
