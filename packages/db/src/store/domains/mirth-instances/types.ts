export interface MirthInstanceRecord {
  id: string;
  name: string;
  environment: string;
  baseUrl: string;
  tlsVerify: boolean;
  caPem: string | null;
  allowInsecureHttp: boolean;
  enabled: boolean;
  settings: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export interface MirthConnectionRecord {
  username: string;
  permissions: string[];
  /** security: sealed, as stored; only the worker (through the delegate) opens it. */
  encryptedCredentials: string;
}

export interface MirthInstanceInput {
  name: string;
  environment: string;
  baseUrl: string;
  tlsVerify: boolean;
  /** invariant: null clears a pinned CA; undefined keeps whatever is stored (on update). */
  caPem: string | null | undefined;
  allowInsecureHttp: boolean;
  enabled: boolean;
}

export interface MirthInstanceStore {
  /** invariant: enabled instances only, by name; `connection` is this person's, or null. */
  listWithConnection(
    subject: string
  ): Promise<{ instance: MirthInstanceRecord; connection: MirthConnectionRecord | null }[]>;
  getConnection(instanceId: string, subject: string): Promise<MirthConnectionRecord | null>;
  upsertConnection(
    instanceId: string,
    subject: string,
    connection: MirthConnectionRecord
  ): Promise<void>;
  /** invariant: only the permissions change; resolves to how many rows changed. */
  updateConnectionPermissions(
    instanceId: string,
    subject: string,
    permissions: string[]
  ): Promise<number>;
  deleteConnection(instanceId: string, subject: string): Promise<number>;
  /** invariant: enabled instances only, by instance id. */
  connectionPermissions(subject: string): Promise<string[][]>;
  /** invariant: enabled or not, by name. */
  list(): Promise<MirthInstanceRecord[]>;
  get(id: string): Promise<MirthInstanceRecord | null>;
  /** invariant: resolves to the new id; rejects with 23505 when the name is taken. */
  create(instance: MirthInstanceInput): Promise<string>;
  /** invariant: resolves to how many rows changed; rejects with 23505 when the name is taken. */
  update(id: string, instance: MirthInstanceInput): Promise<number>;
  /** invariant: every connection to the instance goes with it; resolves to how many went. */
  delete(id: string): Promise<number>;
}
