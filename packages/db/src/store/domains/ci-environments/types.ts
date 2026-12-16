/**
 * invariant: environments stay in the order the space keeps them.
 *
 * why: the store keeps the list as given; which lists are allowed (one
 * production environment holding at most one branch, a branch in one
 * environment) is the caller's rule.
 */

export interface CiEnvironmentRecord {
  spaceId: string;
  name: string;
  production: boolean;
  /** invariant: in the order they were assigned. */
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
  /** invariant: in the order they were saved. */
  list(spaceId: string): Promise<CiEnvironmentRecord[]>;
  /** invariant: replaces the space's whole list, in this order. */
  replace(spaceId: string, environments: CiEnvironmentInput[], updatedBy: string): Promise<void>;
}
