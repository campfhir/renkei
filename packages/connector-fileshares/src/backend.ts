/**
 * why: everything above (tools, routes, admin browse) speaks this interface.
 * SMB and SFTP are one file each behind it, so a library swap, say v9u-smb2
 * for an smbclient wrapper, touches nothing else.
 *
 * invariant: paths passed in are share-relative normalized Unix paths. Each
 * backend joins them under the share's root_path itself, via joinUnder,
 * which re-verifies containment: the last checkpoint before a socket.
 *
 * why: errors are a tag union because callers must tell "the server said no"
 * ('not_found', 'access_denied') from "the call broke" ('connection',
 * 'timeout', 'protocol'), the same rule every connector client here keeps.
 * 'too_large' is its own tag so tools can phrase it honestly instead of as a
 * failure.
 */

import type { Result } from '@campfhir/safe-functions/types';
import type { ShareCredentials } from './credentials';
import type { RawEntry, ShareSummary } from './types';

export type BackendError =
  | 'not_found'
  | 'access_denied'
  | 'connection'
  | 'timeout'
  | 'too_large'
  | 'exists'
  | 'not_empty'
  | 'protocol';

export interface ShareBackend {
  list(path: string): Promise<Result<RawEntry[], BackendError>>;
  stat(path: string): Promise<Result<RawEntry, BackendError>>;
  /** invariant: a file larger than maxBytes is a 'too_large' error, not a truncation. */
  read(path: string, maxBytes: number): Promise<Result<Uint8Array, BackendError>>;
  write(path: string, bytes: Uint8Array): Promise<Result<void, BackendError>>;
  /**
   * invariant: at offset 0 the file is made, or emptied first. Past 0 it
   * must exist already and be exactly `offset` long, which the caller has
   * just checked (SMB writes at the offset, SFTP appends).
   */
  writeAt(path: string, offset: number, bytes: Uint8Array): Promise<Result<void, BackendError>>;
  mkdir(path: string): Promise<Result<void, BackendError>>;
  /**
   * invariant: `kind` comes from a prior stat and selects the protocol
   * primitive. Directory removal is non-recursive: a non-empty directory
   * is a 'not_empty' error, never a tree delete.
   */
  remove(path: string, kind: 'file' | 'dir'): Promise<Result<void, BackendError>>;
  /**
   * invariant: never clobbers. An existing destination is an 'exists'
   * error. One primitive serves rename and move.
   */
  rename(fromPath: string, toPath: string): Promise<Result<void, BackendError>>;
  close(): Promise<void>;
}

export interface OpenBackendOptions {
  /**
   * why: the trust-on-first-use hook. SFTP calls it with the server's
   * host-key fingerprint once the handshake has verified it, so the
   * service layer can record a share's key when none is pinned yet.
   */
  onHostKey?: (fingerprint: string) => void | Promise<void>;
}

export async function openBackend(
  share: ShareSummary,
  credentials: ShareCredentials,
  options: OpenBackendOptions = {}
): Promise<Result<ShareBackend, BackendError>> {
  if (share.protocol === 'smb') {
    const { openSmbBackend } = await import('./smb');
    return openSmbBackend(share, credentials);
  }
  const { openSftpBackend } = await import('./sftp');
  return openSftpBackend(share, credentials, options);
}
