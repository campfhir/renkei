/**
 * Repositories, as Renkei knows them (migration 255): what a code
 * space's pipelines, environments, deployments and health check-ins hang
 * from, so every space on one repository shows the same. A repository is
 * its host (`github` or `bitbucket`) and its name; the name is kept lower
 * case, and the caller passes it so.
 *
 * `repoKey` is how the host's tokens name it — GitHub's `owner/name`,
 * lower case; Bitbucket's repository UUID, without braces — which is how a
 * deploy step's report finds it; null until someone has asked the host.
 *
 * A reader is a person seen to read the repository on its host with their
 * own connection. Who counts as one, and for how long, is the caller's
 * rule; the store keeps when each was last seen to.
 */

export interface CiRepositoryRecord {
  id: string;
  host: string;
  fullName: string;
  repoKey: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CiRepositoryStore {
  get(repositoryId: string): Promise<CiRepositoryRecord | null>;
  find(host: string, fullName: string): Promise<CiRepositoryRecord | null>;
  /** The repository of that host and name, made when there was none. */
  ensure(host: string, fullName: string): Promise<CiRepositoryRecord>;
  /** The repositories a host's tokens name so, the last changed first (ties by id). */
  findByRepoKey(host: string, repoKey: string): Promise<CiRepositoryRecord[]>;
  /** Record how the host's tokens name it, in place of what was recorded. False when there is none. */
  setRepoKey(repositoryId: string, repoKey: string): Promise<boolean>;
  /** Record that this person was seen to read it on its host, then. */
  markReader(repositoryId: string, subject: string, at: Date): Promise<void>;
  /** Forget that this person reads it. False when they were not recorded. */
  dropReader(repositoryId: string, subject: string): Promise<boolean>;
  /** When this person was last seen to read it; null when never. */
  readerCheckedAt(repositoryId: string, subject: string): Promise<Date | null>;
  /** Which of these people were seen to read it, by subject. */
  readersAmong(repositoryId: string, subjects: string[]): Promise<string[]>;
}
