/**
 * A repository's environments (migrations 191 and 255): the names it
 * deploys to — production, dev, staging, whatever it calls them — in the
 * order they are kept, each with the repository branches assigned to it.
 * One list a repository, the same for every code space on it.
 * The store keeps the list as given; which lists are allowed (one
 * production environment holding at most one branch, a branch in one
 * environment) is the caller's rule.
 */

export interface CiEnvironmentRecord {
  repositoryId: string;
  name: string;
  /** True for the repository's production environment. */
  production: boolean;
  /** The branches whose pipelines deploy it, in the order they were assigned. */
  branches: string[];
  updatedBy: string;
  updatedAt: Date;
}

export interface CiEnvironmentInput {
  name: string;
  production: boolean;
  branches: string[];
}

export interface CiEnvironmentStore {
  /** The repository's environments, in the order they were saved. */
  list(repositoryId: string): Promise<CiEnvironmentRecord[]>;
  /** Replace the repository's whole list with this one, in this order. */
  replace(
    repositoryId: string,
    environments: CiEnvironmentInput[],
    updatedBy: string
  ): Promise<void>;
}
