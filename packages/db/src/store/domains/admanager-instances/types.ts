export interface AdManagerInstanceRecord {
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

export interface AdManagerConnectionRecord {
  technicianName: string;
  permissions: string[];
  /** security: sealed as stored; only the worker (through the delegate) opens it. */
  encryptedCredentials: string;
}

export interface AdManagerInstanceInput {
  name: string;
  environment: string;
  baseUrl: string;
  tlsVerify: boolean;
  /** invariant: null clears a pinned CA; undefined keeps whatever is stored (on update). */
  caPem: string | null | undefined;
  allowInsecureHttp: boolean;
  enabled: boolean;
  /**
   * why: on update the owned keys are dropped from the stored object and
   * `values` laid over what remains, so a key a later migration adds survives
   * an edit from an older form. On create it is written whole.
   */
  settings: { ownedKeys: string[]; values: Record<string, string> };
}

export interface AdManagerInstanceStore {
  /** invariant: enabled instances only, by name; the connection is this person's, or null. */
  listWithConnection(
    subject: string
  ): Promise<{ instance: AdManagerInstanceRecord; connection: AdManagerConnectionRecord | null }[]>;
  getConnection(instanceId: string, subject: string): Promise<AdManagerConnectionRecord | null>;
  upsertConnection(
    instanceId: string,
    subject: string,
    connection: AdManagerConnectionRecord
  ): Promise<void>;
  updateConnectionPermissions(
    instanceId: string,
    subject: string,
    permissions: string[]
  ): Promise<number>;
  deleteConnection(instanceId: string, subject: string): Promise<number>;
  /** invariant: enabled instances only, by instance id. */
  connectionPermissions(subject: string): Promise<string[][]>;
  /** invariant: every instance, enabled or not, by name. */
  list(): Promise<AdManagerInstanceRecord[]>;
  get(id: string): Promise<AdManagerInstanceRecord | null>;
  /** invariant: rejects with 23505 when the name is taken. */
  create(instance: AdManagerInstanceInput): Promise<string>;
  /** invariant: rejects with 23505 when the name is taken. */
  update(id: string, instance: AdManagerInstanceInput): Promise<number>;
  /** invariant: every connection to the instance goes with it. */
  delete(id: string): Promise<number>;
}
