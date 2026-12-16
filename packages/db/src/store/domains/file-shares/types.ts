/**
 * invariant: `protocol` is the stored string, as an admin registered it;
 * @renkei/connector-fileshares validates it.
 */
export interface FileShareRecord {
  id: string;
  name: string;
  protocol: string;
  host: string;
  port: number | null;
  shareName: string | null;
  rootPath: string;
  caseInsensitive: boolean;
  enabled: boolean;
  hostKeyFingerprint: string | null;
  settings: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export interface FileShareConnectionRecord {
  username: string;
  toolAccess: string;
  allowDelete: boolean;
  /** security: sealed, as stored; only the worker (through the delegate) opens it. */
  encryptedCredentials: string;
}

export interface FileShareInput {
  name: string;
  protocol: string;
  host: string;
  port: number | null;
  shareName: string | null;
  rootPath: string;
  caseInsensitive: boolean;
  enabled: boolean;
  hostKeyFingerprint: string | null;
}

export interface FileShareStore {
  /** invariant: enabled shares only, by name; `connection` is this person's, or null. */
  listWithConnection(
    subject: string
  ): Promise<{ share: FileShareRecord; connection: FileShareConnectionRecord | null }[]>;
  getConnection(shareId: string, subject: string): Promise<FileShareConnectionRecord | null>;

  upsertConnection(
    shareId: string,
    subject: string,
    connection: FileShareConnectionRecord
  ): Promise<void>;
  /** invariant: only the exposure choice changes; resolves to how many rows changed. */
  updateConnectionExposure(
    shareId: string,
    subject: string,
    exposure: { toolAccess: string; allowDelete: boolean }
  ): Promise<number>;
  deleteConnection(shareId: string, subject: string): Promise<number>;
  /** invariant: enabled shares only, by share id. */
  connectionExposures(subject: string): Promise<{ toolAccess: string; allowDelete: boolean }[]>;
  /** invariant: enabled or not, by name. */
  list(): Promise<FileShareRecord[]>;
  get(id: string): Promise<FileShareRecord | null>;
  /** invariant: resolves to the new id; rejects with 23505 when the name is taken. */
  create(share: FileShareInput): Promise<string>;
  /** invariant: resolves to how many rows changed; rejects with 23505 when the name is taken. */
  update(id: string, share: FileShareInput): Promise<number>;
  /**
   * invariant: pins a host key only where none is pinned yet; resolves to how
   * many rows changed.
   */
  recordHostKeyFingerprint(id: string, fingerprint: string): Promise<number>;
  /** invariant: every connection to the share goes with it; resolves to how many shares went. */
  delete(id: string): Promise<number>;
}
