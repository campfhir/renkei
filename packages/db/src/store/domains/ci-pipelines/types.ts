/**
 * why: a pipeline file lives on a branch, so the builder keeps one pipeline
 * for each branch.
 *
 * invariant: the spec is JSON the store keeps as given; @renkei/ci-blocks
 * reads and checks it.
 */

export interface CiPipelineRecord {
  spaceId: string;

  branch: string;
  host: string;
  spec: unknown;
  /**
   * invariant: the file as the builder last put it in a pull request against
   * the branch; null until it has.
   */
  writtenText: string | null;
  writtenAt: Date | null;
  pullRequestUrl: string | null;
  /** invariant: the repository as its host's tokens name it; null until known. */
  repoKey: string | null;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CiPipelineStore {
  get(spaceId: string, branch: string): Promise<CiPipelineRecord | null>;
  /** invariant: by branch. */
  listForSpace(spaceId: string): Promise<CiPipelineRecord[]>;
  /** invariant: the last saved first (ties by space id, then branch). */
  findByRepoKey(host: string, repoKey: string): Promise<CiPipelineRecord[]>;
  /** invariant: set on each of the space's pipelines. False when it has none. */
  setRepoKey(spaceId: string, repoKey: string): Promise<boolean>;
  /** invariant: replacing a pipeline's spec and host keeps what was written. */
  save(
    spaceId: string,
    branch: string,
    input: { host: string; spec: unknown; updatedBy: string }
  ): Promise<void>;
  /** invariant: false when the branch has no pipeline. */
  markWritten(
    spaceId: string,
    branch: string,
    input: { text: string; pullRequestUrl: string | null }
  ): Promise<boolean>;
}
