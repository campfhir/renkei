/**
 * invariant: an archive moves out of the sandbox and into the blob store
 * when the sandbox is evicted, and back when the scope gets a new one
 * (orchestrator.ts). The orchestrator only relays the stream: it is never
 * held whole, here or in the store, and never unpacked outside a sandbox.
 * The packing, a Zstandard-compressed tar, is the sandbox worker's own
 * (apps/worker-sandbox/src/archive.ts).
 */

import { createHash } from 'node:crypto';
import type { SandboxArchiveStore } from '@renkei/db';

export const ARCHIVE_CONTENT_TYPE = 'application/zstd';

/** invariant: each method throws with why on failure. */
export interface ArchiveBlobs {
  put(key: string, body: AsyncIterable<Uint8Array>): Promise<{ sizeBytes: number }>;
  /** invariant: null when there is no object under the key. */
  get(key: string): Promise<ReadableStream<Uint8Array> | null>;
  /** invariant: already gone is fine. */
  delete(key: string): Promise<void>;
}

export interface ArchiveSandbox {
  url: string;
  headers: Record<string, string>;
}

export interface ArchiveTransfer {
  /** invariant: throws when the sandbox refuses. */
  download(sandbox: ArchiveSandbox): Promise<AsyncIterable<Uint8Array>>;
  /** invariant: resolves once the archive is unpacked in the sandbox. */
  upload(sandbox: ArchiveSandbox, body: ReadableStream<Uint8Array>): Promise<void>;
}

export interface ArchiveOptions {
  store: () => SandboxArchiveStore;
  blobs: ArchiveBlobs;
  transfer?: ArchiveTransfer;
  /**
   * invariant: an archive nobody has come back for after this long is
   * dropped. A function is asked on every sweep (the organization's
   * setting); a null answer means the setting could not be read, and drops
   * nothing this sweep.
   */
  retentionMs?: number | (() => Promise<number | null>);
}

export const DEFAULT_ARCHIVE_RETENTION_MS = 90 * 24 * 60 * 60_000;

/**
 * security: built from a hash and an id, never from the scope's own text.
 * A subject is whatever the identity provider says it is.
 */
export function archiveBlobKey(routeKey: string, sandboxId: string): string {
  const scope = createHash('sha256').update(routeKey).digest('hex');
  return `sandbox-archives/${scope}/${sandboxId}.tar.zst`;
}

async function refusal(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  return `HTTP ${response.status}${text ? `: ${text.slice(0, 500)}` : ''}`;
}

/** why: the time a whole archive may take to move; a sandbox's disk is tens of gigabytes at most. */
const TRANSFER_TIMEOUT_MS = 60 * 60_000;

export const httpArchiveTransfer: ArchiveTransfer = {
  async download(sandbox) {
    const response = await fetch(`${sandbox.url}/v1/archive`, {
      method: 'POST',
      headers: sandbox.headers,
      signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
    });
    if (!response.ok || !response.body) {
      throw new Error(`the sandbox did not hand over an archive (${await refusal(response)})`);
    }
    return response.body;
  },
  async upload(sandbox, body) {
    const response = await fetch(`${sandbox.url}/v1/restore`, {
      method: 'POST',
      headers: { ...sandbox.headers, 'content-type': ARCHIVE_CONTENT_TYPE },
      body,
      // vendor: a streamed request body, sent as it is read and never buffered.
      duplex: 'half',
      signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`the sandbox did not take the archive (${await refusal(response)})`);
    }
    await response.body?.cancel();
  },
};
