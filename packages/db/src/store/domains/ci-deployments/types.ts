/**
 * Deployments as pipelines report them (migration 186): one row per run of
 * a step deploying an environment of a repository (migration 255: every
 * code space on it shows the same), written when it starts and updated
 * when it ends. The caller says when (`at`), so a row
 * is the same in either store.
 */

export type CiDeploymentStatus = 'started' | 'succeeded' | 'failed';

export interface CiDeploymentRecord {
  id: string;
  repositoryId: string;
  environment: string;
  status: string;
  commitSha: string;
  branch: string | null;
  target: string | null;
  /** The host's run, `bitbucket:412` or `github:2231.1`. */
  runId: string;
  runUrl: string | null;
  detail: string | null;
  /** Who set the run going, when the host says. */
  actor: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

export interface CiDeploymentReport {
  repositoryId: string;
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
   * A run's report: a new row when it is the run's first for that
   * environment, else the row updated — its outcome, what it says, and
   * when it finished. A start reported after the end does not undo it.
   * Answers the row's id.
   */
  record(report: CiDeploymentReport): Promise<string>;
  /** Each repository's newest deployment of each environment, by repository, then environment. */
  latest(repositoryIds: string[]): Promise<CiDeploymentRecord[]>;
  /** The newest deployments across the repositories, newest first (ties by id). */
  recent(repositoryIds: string[], limit: number): Promise<CiDeploymentRecord[]>;
}
