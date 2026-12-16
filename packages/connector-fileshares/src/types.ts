/**
 * security: Renkei holds no authorization model of its own here. Every
 * person connects a share with their own credentials, and the file server
 * decides what that account may read, write or delete, the same delegation
 * every other connector practices with OAuth.
 *
 * invariant: the person's LLM-exposure choice (`ToolAccess` and delete
 * consent) narrows what the MCP tools may attempt with credentials the
 * person already holds. It never widens it.
 */

export type ShareProtocol = 'smb' | 'sftp';

export function isShareProtocol(value: unknown): value is ShareProtocol {
  return value === 'smb' || value === 'sftp';
}

/** invariant: connection details only, no credentials. */
export interface ShareSummary {
  id: string;
  name: string;
  protocol: ShareProtocol;
  host: string;
  /** invariant: null means the protocol default (445 / 22), applied at connect time. */
  port: number | null;
  /** invariant: the SMB share component of \\host\share; null for SFTP. */
  shareName: string | null;
  /** invariant: normalized; every user path resolves under it. */
  rootPath: string;
  caseInsensitive: boolean;
  enabled: boolean;
  /**
   * invariant: SFTP only, the server's SSH host key as an OpenSSH
   * `SHA256:<base64>` fingerprint. Null for SMB, and for an SFTP share
   * nobody has connected to yet.
   *
   * security: entered by an admin, or recorded on the first successful
   * connection (trust-on-first-use) for the admin to confirm. Every later
   * connection refuses a server presenting any other key.
   */
  hostKeyFingerprint: string | null;
}

/**
 * why: 'read' is the floor, since a connection with no read exposure would
 * have no point. Delete is its own switch because file-server deletion is
 * permanent: write and delete may be one permission on the server, but
 * they deserve separate consent at the model boundary.
 */
export type ToolAccess = 'read' | 'read_write';

export function isToolAccess(value: unknown): value is ToolAccess {
  return value === 'read' || value === 'read_write';
}

export interface ShareConnection {
  /** security: display only, not a secret. */
  username: string;
  toolAccess: ToolAccess;
  allowDelete: boolean;
}

export type EntryKind = 'file' | 'dir';

export interface RawEntry {
  name: string;
  kind: EntryKind;
  size: number | null;
  modifiedAt: Date | null;
  /**
   * vendor: stat-only extras, absent from listings and null where the
   * protocol has nothing to say. SFTP reports numeric uid/gid but no birth
   * time; SMB reports a creation time but no owner without a security query.
   */
  createdAt?: Date | null;
  owner?: string | null;
  group?: string | null;
}

export interface ShareEntry extends RawEntry {
  path: string;
}
