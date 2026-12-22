/**
 * A repository's pipelines (migrations 185, 191 and 255), one per branch:
 * a pipeline file lives on a branch, so the builder keeps one for each,
 * the same for every code space on the repository. The
 * spec is JSON the store keeps as given (@renkei/ci-blocks reads and
 * checks it), with the host it was built for and the file as the builder
 * last put it in a pull request against that branch.
 */

export interface CiPipelineRecord {
  repositoryId: string;
  /** The branch the pipeline's file lives on. */
  branch: string;
  host: string;
  spec: unknown;
  /** The file as the builder last wrote it; null until it has. */
  writtenText: string | null;
  writtenAt: Date | null;
  pullRequestUrl: string | null;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CiPipelineStore {
  get(repositoryId: string, branch: string): Promise<CiPipelineRecord | null>;
  /** The repository's pipelines, by branch. */
  listForRepository(repositoryId: string): Promise<CiPipelineRecord[]>;
  /** Create the branch's pipeline, or replace its spec and host; what was written is kept. */
  save(
    repositoryId: string,
    branch: string,
    input: { host: string; spec: unknown; updatedBy: string }
  ): Promise<void>;
  /** Record the file a pull request carried. False when the branch has no pipeline. */
  markWritten(
    repositoryId: string,
    branch: string,
    input: { text: string; pullRequestUrl: string | null }
  ): Promise<boolean>;
}
