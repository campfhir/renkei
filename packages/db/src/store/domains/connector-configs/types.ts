/**
 * security: `encryptedSecrets` is the sealed envelope exactly as written.
 * Opening it is the caller's (@renkei/connector-config), never the store's.
 */
export interface ConnectorConfigRecord {
  connector: string;
  enabled: boolean;
  /** invariant: the inspectable, non-secret jsonb, parsed. */
  settings: unknown;
  encryptedSecrets: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ConnectorConfigStore {
  get(connector: string): Promise<ConnectorConfigRecord | null>;
  /** invariant: by connector key. */
  list(options?: { enabledOnly?: boolean }): Promise<ConnectorConfigRecord[]>;
  /** invariant: `createdAt` is kept on replace. */
  upsert(config: {
    connector: string;
    enabled: boolean;
    settings: unknown;
    encryptedSecrets: string;
  }): Promise<void>;
}
