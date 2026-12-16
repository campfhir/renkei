/**
 * invariant: one row per run of a step deploying an environment of a code
 * space, written when it starts and updated when it ends.
 *
 * why: the caller says when (`at`), so a row is the same in either store.
 */

export type CiDeploymentStatus = 'started' | 'succeeded' | 'failed';

export interface CiDeploymentRecord {
  id: string;
  spaceId: string;
  environment: string;
  status: string;
  commitSha: string;
  branch: string | null;
  target: string | null;
  /** example: `bitbucket:412` or `github:2231.1`, the host's run. */
  runId: string;
  runUrl: string | null;
  detail: string | null;
  /** invariant: null when the host does not say who set the run going. */
  actor: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

export interface CiDeploymentReport {
  spaceId: string;
  environment: string;
  status: CiDeploymentStatus;
  commitSha: string;
  branch: string | null;
  target: string | null;
  runId: string;
  runUrl: string | null;
  detail: string | null;
  actor: string | null;
  at: Date;
}

export interface CiDeploymentStore {
  /**
   * invariant: a new row when it is the run's first report for that
   * environment, else the row is updated. A start reported after the end does
   * not undo it.
   */
  record(report: CiDeploymentReport): Promise<string>;
  /** invariant: each space's newest deployment of each environment, by space, then environment. */
  latest(spaceIds: string[]): Promise<CiDeploymentRecord[]>;
  /** invariant: newest first, ties by id. */
  recent(spaceIds: string[], limit: number): Promise<CiDeploymentRecord[]>;
}
