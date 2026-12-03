/**
 * The client for the fileshare worker (apps/worker-fileshares) — the ONLY
 * way any other process touches share bytes. SMB/SFTP sessions are heavy
 * I/O against servers with no self-defense, so they live in that dedicated
 * process; a caller of this client holds no protocol library and decrypts
 * no credential — the worker resolves the CALLER'S OWN stored credential
 * per call, which is why every function here carries the caller's
 * `subject`: the file server then authorizes each operation as that
 * account.
 *
 * Shared between apps/web (interactive fileshare_* tools, the files
 * browser REST routes) and apps/worker (the document-ocr-pipeline batch
 * handler reading source documents) — both need to reach the same
 * isolated worker over the same authenticated HTTP seam, and a single
 * client here is what keeps the two from drifting apart.
 *
 * Configuration: DELEGATE_WORKER_URL + DELEGATE_WORKER_API_KEY (the delegate
 * forwards to the worker; see `config()`). Both
 * absent-or-set-together; a missing pair means every operation answers
 * 'unconfigured' — file shares are down, never open.
 *
 * Errors keep the worker's tag + message so each surface phrases its own
 * refusals; `clientFailure` gives callers one shared status+string mapping
 * so a person and a model hear the same answer.
 */

import type { EntryKind, ShareCredentials } from '@renkei/connector-fileshares';
import { isRecord } from '@renkei/guards';

export interface WireShareRef {
  id: string;
  name: string;
}

/** A directory entry as the worker serializes it (dates as ISO strings). */
export interface WireEntry {
  name: string;
  path: string;
  kind: EntryKind;
  size: number | null;
  modifiedAt: string | null;
}

export interface WireListing {
  share: WireShareRef;
  path: string;
  entries: WireEntry[];
}

export interface WireStat {
  share: WireShareRef;
  path: string;
  kind: EntryKind;
  size: number | null;
  modifiedAt: string | null;
  createdAt: string | null;
  owner: string | null;
  group: string | null;
}

export interface WireRemovePreview {
  share: WireShareRef;
  path: string;
  kind: EntryKind;
  size: number | null;
  modifiedAt: string | null;
}

export interface WireRelocation {
  share: WireShareRef;
  path: string;
  unchanged: boolean;
}

export type FileshareClientError =
  /** DELEGATE_WORKER_URL / _API_KEY are not set. */
  | { kind: 'unconfigured' }
  /** The worker could not be reached or answered garbage. */
  | { kind: 'unreachable'; message: string }
  /** The worker refused or failed the operation; type is the service tag. */
  | { kind: 'op'; type: string; message: string | undefined; status: number };

export type ClientResult<T> = { ok: true; val: T } | { ok: false; err: FileshareClientError };

export interface FileshareTarget {
  shareId: string;
  subject: string;
}

const REQUEST_TIMEOUT_MS = 90_000;

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function optStr(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * The worker is reached THROUGH the delegate (docs/delegate-key-design.md,
 * decision 2): `forward/fileshares/<op>` on DELEGATE_WORKER_URL. The
 * delegate opens the person's share credential — this process holds no
 * key — and forwards the op with it attached; FILESHARES_WORKER_URL is
 * the delegate's setting now.
 */
function config(): { url: string; key: string } | null {
  const url = process.env.DELEGATE_WORKER_URL?.trim().replace(/\/$/, '');
  const key = process.env.DELEGATE_WORKER_API_KEY?.trim();
  if (!url || !key) return null;
  return { url: `${url}/v1/forward/fileshares`, key };
}

function unreachable(message: string): { ok: false; err: FileshareClientError } {
  return { ok: false, err: { kind: 'unreachable', message } };
}

async function opFailure(response: Response): Promise<{ ok: false; err: FileshareClientError }> {
  let type = 'internal';
  let message: string | undefined;
  try {
    const parsed: unknown = await response.json();
    if (isRecord(parsed) && isRecord(parsed.error)) {
      type = str(parsed.error.type) || 'internal';
      message = optStr(parsed.error.message);
    }
  } catch {
    // A non-JSON failure body: keep the generic tag.
  }
  // The delegate answers `unconfigured` when it has no address for the
  // file-share worker — the same fail-closed "not configured" as before.
  if (type === 'unconfigured') return { ok: false, err: { kind: 'unconfigured' } };
  return { ok: false, err: { kind: 'op', type, message, status: response.status } };
}

async function callOp(op: string, body: unknown): Promise<ClientResult<Response>> {
  const cfg = config();
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/${op}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  return { ok: true, val: response };
}

async function callJson(op: string, body: unknown): Promise<ClientResult<unknown>> {
  const called = await callOp(op, body);
  if (!called.ok) return called;
  try {
    return { ok: true, val: await called.val.json() };
  } catch {
    return unreachable('The file share service answered an unreadable response.');
  }
}

function kindOf(value: unknown): EntryKind | null {
  return value === 'file' || value === 'dir' ? value : null;
}

function sizeOf(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

function shareRefOf(value: unknown): WireShareRef | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  const name = str(value.name);
  return id && name ? { id, name } : null;
}

function wireEntryOf(value: unknown): WireEntry | null {
  if (!isRecord(value)) return null;
  const kind = kindOf(value.kind);
  if (!kind) return null;
  return {
    name: str(value.name),
    path: str(value.path),
    kind,
    size: sizeOf(value.size),
    modifiedAt: optStr(value.modifiedAt) ?? null,
  };
}

function malformed<T>(): ClientResult<T> {
  return {
    ok: false,
    err: { kind: 'unreachable', message: 'The file share service answered an unexpected shape.' },
  };
}

export async function fsListFolder(
  target: FileshareTarget,
  path: string
): Promise<ClientResult<WireListing>> {
  const result = await callJson('list', { ...target, path });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  const share = shareRefOf(value.share);
  if (!share) return malformed();
  const entries: WireEntry[] = [];
  if (!Array.isArray(value.entries)) return malformed();
  for (const raw of value.entries) {
    const entry = wireEntryOf(raw);
    if (!entry) return malformed();
    entries.push(entry);
  }
  return { ok: true, val: { share, path: str(value.path), entries } };
}

export async function fsStatEntry(
  target: FileshareTarget,
  path: string
): Promise<ClientResult<WireStat>> {
  const result = await callJson('stat', { ...target, path });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  const share = shareRefOf(value.share);
  const kind = kindOf(value.kind);
  if (!share || !kind) return malformed();
  return {
    ok: true,
    val: {
      share,
      path: str(value.path),
      kind,
      size: sizeOf(value.size),
      modifiedAt: optStr(value.modifiedAt) ?? null,
      createdAt: optStr(value.createdAt) ?? null,
      owner: optStr(value.owner) ?? null,
      group: optStr(value.group) ?? null,
    },
  };
}

export async function fsReadFile(
  target: FileshareTarget,
  path: string,
  maxBytes?: number
): Promise<ClientResult<Uint8Array>> {
  const called = await callOp('read', { ...target, path, maxBytes });
  if (!called.ok) return called;
  try {
    return { ok: true, val: new Uint8Array(await called.val.arrayBuffer()) };
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
}

export async function fsWriteFile(
  target: FileshareTarget,
  path: string,
  bytes: Uint8Array
): Promise<ClientResult<{ path: string }>> {
  const cfg = config();
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  const query = new URLSearchParams({ ...target, path });
  // Copy into a plain ArrayBuffer: BodyInit does not accept a view over a
  // possibly-shared buffer, and the copy is bounded by the org's upload cap.
  const payload = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(payload).set(bytes);
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/write?${query.toString()}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/octet-stream' },
      body: payload,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  try {
    const parsed: unknown = await response.json();
    return { ok: true, val: { path: isRecord(parsed) ? str(parsed.path) : path } };
  } catch {
    return { ok: true, val: { path } };
  }
}

/** How a piece of a file written at an offset landed (`fsWritePart`). */
export interface WireWritePart {
  /** How much of the file the share holds now. */
  offset: number;
  /** The file is whole and at its path. */
  done: boolean;
  /**
   * The piece did not start where the share's copy ends and was not
   * written; `offset` says where the next one starts.
   */
  moved: boolean;
}

/** One piece of a file may take this long: it is streamed, and a slow share is not a dead one. */
const WRITE_PART_TIMEOUT_MS = 10 * 60_000;

/**
 * One piece of a file of any size, written at `offset` as it arrives:
 * `body` is passed on through the delegate to the share, never held.
 * `total` is the file's size; the piece that reaches it moves the file
 * into place, over one already there. The share's own count of what has
 * arrived is the truth: a piece that starts elsewhere comes back `moved`
 * with where to carry on, and a piece at 0 starts the file over.
 */
export async function fsWritePart(
  target: FileshareTarget,
  path: string,
  piece: {
    offset: number;
    total: number;
    body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>;
  }
): Promise<ClientResult<WireWritePart>> {
  const cfg = config();
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  const query = new URLSearchParams({
    ...target,
    path,
    offset: String(piece.offset),
    total: String(piece.total),
  });
  let response: Response;
  try {
    const init: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/octet-stream' },
      body: piece.body,
      // A streamed body is sent as it is read: Node asks for this to be said.
      duplex: 'half',
      signal: AbortSignal.timeout(WRITE_PART_TIMEOUT_MS),
    };
    response = await fetch(`${cfg.url}/write-part?${query.toString()}`, init);
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok && response.status !== 409) return opFailure(response);
  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    return unreachable('The file share service answered an unreadable response.');
  }
  if (!isRecord(parsed) || typeof parsed.offset !== 'number') {
    // A 409 that is not about the offset (something is at the path) is a refusal like any other.
    const error = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : {};
    return {
      ok: false,
      err: {
        kind: 'op',
        type: str(error.type) || 'internal',
        message: optStr(error.message),
        status: response.status,
      },
    };
  }
  return {
    ok: true,
    val: { offset: parsed.offset, done: parsed.done === true, moved: response.status === 409 },
  };
}

/** Drops what has arrived of a file written in pieces to `path`; the file itself is not touched. */
export async function fsDiscardPart(
  target: FileshareTarget,
  path: string
): Promise<ClientResult<void>> {
  const called = await callOp('discard-part', { ...target, path });
  return called.ok ? { ok: true, val: undefined } : called;
}

export async function fsMakeFolder(
  target: FileshareTarget,
  path: string
): Promise<ClientResult<{ share: WireShareRef; path: string }>> {
  const result = await callJson('mkdir', { ...target, path });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  const share = shareRefOf(value.share);
  if (!share) return malformed();
  return { ok: true, val: { share, path: str(value.path) } };
}

export async function fsRemoveEntry(
  target: FileshareTarget,
  path: string
): Promise<ClientResult<{ share: WireShareRef; path: string }>> {
  const result = await callJson('remove', { ...target, path });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  const share = shareRefOf(value.share);
  if (!share) return malformed();
  return { ok: true, val: { share, path: str(value.path) } };
}

export async function fsPreviewRemove(
  target: FileshareTarget,
  path: string
): Promise<ClientResult<WireRemovePreview>> {
  const result = await callJson('remove-preview', { ...target, path });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value)) return malformed();
  const share = shareRefOf(value.share);
  const kind = kindOf(value.kind);
  if (!share || !kind) return malformed();
  return {
    ok: true,
    val: {
      share,
      path: str(value.path),
      kind,
      size: sizeOf(value.size),
      modifiedAt: optStr(value.modifiedAt) ?? null,
    },
  };
}

function relocationOf(value: unknown): WireRelocation | null {
  if (!isRecord(value)) return null;
  const share = shareRefOf(value.share);
  if (!share) return null;
  return { share, path: str(value.path), unchanged: value.unchanged === true };
}

export async function fsMoveEntry(
  target: FileshareTarget,
  path: string,
  toFolder: string
): Promise<ClientResult<WireRelocation>> {
  const result = await callJson('move', { ...target, path, toFolder });
  if (!result.ok) return result;
  const relocation = relocationOf(result.val);
  return relocation ? { ok: true, val: relocation } : malformed();
}

export async function fsRenameEntry(
  target: FileshareTarget,
  path: string,
  newName: string
): Promise<ClientResult<WireRelocation>> {
  const result = await callJson('rename', { ...target, path, newName });
  if (!result.ok) return result;
  const relocation = relocationOf(result.val);
  return relocation ? { ok: true, val: relocation } : malformed();
}

export interface TestConnectionPayload {
  /** The stored share the credential is tried against. */
  shareId: string;
  credentials: ShareCredentials;
}

export interface TestConnectionResult {
  entries: number;
  /** SFTP: the host key the handshake verified, and whether this connection was the one that recorded it (trust-on-first-use). */
  hostKey?: { fingerprint: string; recorded: boolean };
}

export async function fsTestConnection(
  payload: TestConnectionPayload
): Promise<ClientResult<TestConnectionResult>> {
  const result = await callJson('test-connection', payload);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || typeof value.entries !== 'number') return malformed();
  const hostKey =
    isRecord(value.hostKey) && typeof value.hostKey.fingerprint === 'string'
      ? { fingerprint: value.hostKey.fingerprint, recorded: value.hostKey.recorded === true }
      : undefined;
  return { ok: true, val: { entries: value.entries, ...(hostKey ? { hostKey } : {}) } };
}

/**
 * One shared mapping from a client error to an HTTP answer, so a person in
 * the files browser and a model over MCP hear the same refusal. Resolution
 * tags get their own phrasings; backend tags fall back to the worker's
 * message. 'access_denied' is the file server's own verdict on the caller's
 * account — Renkei adds no verdicts of its own.
 */
export function clientFailure(error: FileshareClientError): { status: number; message: string } {
  if (error.kind === 'unconfigured') {
    return { status: 503, message: 'The file share service is not configured' };
  }
  if (error.kind === 'unreachable') {
    return { status: 502, message: 'The file share service cannot be reached' };
  }
  switch (error.type) {
    case 'no_share':
      return { status: 404, message: 'Not found' };
    case 'not_connected':
      return {
        status: 403,
        message: 'You have not connected this share — add your credentials on the Connectors page',
      };
    case 'bad_credentials':
      return {
        status: 503,
        message: 'Your stored credentials for this share cannot be read — reconnect it',
      };
    case 'access_denied':
      return { status: 403, message: 'The file server refused this with your credentials' };
    case 'store':
      return { status: 500, message: 'Could not read share access' };
    default:
      return { status: error.status, message: error.message ?? error.type };
  }
}
