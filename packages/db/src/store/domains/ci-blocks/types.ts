/**
 * invariant: published versions never change. The definition is JSON the store
 * keeps as given; @renkei/ci-blocks reads and checks it. A key already taken is
 * refused with 23505.
 */

export interface CiBlockRecord {
  id: string;
  /** example: `deploy-systemd`, how a pipeline names the block. */
  key: string;
  name: string;
  description: string | null;
  kind: string;
  /** invariant: null when nothing is unpublished. */
  draft: unknown;
  /** invariant: 0 before the first published version. */
  latestVersion: number;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CiBlockVersionRecord {
  blockId: string;
  version: number;
  definition: unknown;
  publishedBy: string;
  publishedAt: Date;
}

export interface CiBlockStore {
  /** invariant: by name, ties by id. */
  list(): Promise<CiBlockRecord[]>;
  get(id: string): Promise<CiBlockRecord | null>;
  getByKey(key: string): Promise<CiBlockRecord | null>;
  /** invariant: its definition is a draft until published. */
  create(input: {
    key: string;
    name: string;
    description: string | null;
    kind: string;
    draft: unknown;
    createdBy: string;
  }): Promise<string>;
  /** invariant: false when there is no such block. */
  saveDraft(
    id: string,
    input: { name: string; description: string | null; kind: string; draft: unknown }
  ): Promise<boolean>;
  /** invariant: back to the latest published version; false when there was no draft. */
  discardDraft(id: string): Promise<boolean>;
  /**
   * invariant: at once: the version written, the draft cleared, `latestVersion`
   * moved on. Null when there is no such block or nothing to publish.
   */
  publish(id: string, publishedBy: string): Promise<number | null>;
  /** invariant: newest first. */
  listVersions(id: string): Promise<CiBlockVersionRecord[]>;
  getVersion(id: string, version: number): Promise<CiBlockVersionRecord | null>;
  /** invariant: deletes the block and every version of it. */
  delete(id: string): Promise<boolean>;
}
