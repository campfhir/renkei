/**
 * invariant: `transport`, `authMode` and `orgAuthKind` are the stored strings
 * (@renkei/connector-mcp narrows them). `iconType` is the media type of the
 * uploaded picture, null when there is none; its bytes are read apart
 * (`getIcon`).
 *
 * security: `encryptedClientSecret` and `encryptedOrgCredential` are the sealed
 * values exactly as written.
 */
export interface McpServerRecord {
  id: string;
  slug: string;
  name: string;
  url: string;
  transport: string;
  authMode: string;
  context: string;
  oauth: unknown;
  clientId: string | null;
  encryptedClientSecret: string | null;
  scopes: string | null;
  enabled: boolean;
  iconUrl: string | null;
  iconType: string | null;
  orgAuthKind: string | null;
  orgAuthHeader: string | null;
  encryptedOrgCredential: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewMcpServerRecord {
  slug: string;
  name: string;
  url: string;
  transport: string;
  authMode: string;
  context: string;
  scopes: string | null;
  clientId: string | null;
  encryptedClientSecret: string | null;
  enabled: boolean;
  iconUrl?: string | null;
  orgAuthKind?: string | null;
  orgAuthHeader?: string | null;
  encryptedOrgCredential?: string | null;
}

/** invariant: undefined keeps the stored value, null clears a nullable one. */
export interface McpServerPatch {
  name?: string;
  url?: string;
  transport?: string;
  authMode?: string;
  context?: string;
  scopes?: string | null;
  enabled?: boolean;
  clientId?: string | null;
  encryptedClientSecret?: string | null;
  oauth?: unknown;
  iconUrl?: string | null;
  orgAuthKind?: string | null;
  orgAuthHeader?: string | null;
  encryptedOrgCredential?: string | null;
}

/** invariant: the bytes are in base64, beside their media type. */
export interface McpServerIconRecord {
  contentType: string;
  data: string;
}

/** invariant: one person's cached list for one server, as stored (parsed JSON). */
export interface McpToolListRecord {
  serverId: string;
  tools: unknown;
  fetchedAt: Date;
}

export interface McpServerStore {
  /** invariant: by name (ties by id). */
  list(): Promise<McpServerRecord[]>;
  get(id: string): Promise<McpServerRecord | null>;
  getBySlug(slug: string): Promise<McpServerRecord | null>;
  /** invariant: rejects with 23505 when the slug is taken. */
  create(server: NewMcpServerRecord): Promise<McpServerRecord>;
  /** invariant: touches `updatedAt`; null when there is no such server. */
  update(id: string, patch: McpServerPatch): Promise<McpServerRecord | null>;
  /** invariant: its cached tool lists and its picture go with it; resolves to how many went. */
  delete(id: string): Promise<number>;
  /**
   * invariant: null removes the picture. `iconType` is set to match and
   * `updatedAt` touched; null when there is no such server.
   */
  setIcon(id: string, icon: McpServerIconRecord | null): Promise<McpServerRecord | null>;

  getIcon(id: string): Promise<McpServerIconRecord | null>;
  /** invariant: replaces this person's list for the server, stamped now. */
  saveToolList(serverId: string, subject: string, tools: unknown): Promise<void>;
  /** invariant: by server id. */
  listToolLists(subject: string): Promise<McpToolListRecord[]>;
  /**
   * why: for when a server's address or sign-in changed, which makes everyone's
   * lists stale.
   *
   * invariant: resolves to how many went.
   */
  clearToolListsForServer(serverId: string): Promise<number>;
  /** invariant: resolves to how many went. */
  clearToolList(serverId: string, subject: string): Promise<number>;
}
