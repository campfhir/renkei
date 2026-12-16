/**
 * vendor: @tryjsky/v9u-smb2 is pure-JS SMB2/3. The fork replaces the
 * upstream NTLM MD4, which OpenSSL 3 removed, with js-md4; plain v9u-smb2
 * cannot authenticate on Node 22+.
 *
 * why: chosen over an smbclient CLI wrapper because the runtime images are
 * bare node:24-alpine and a binary dependency would touch every stage of the
 * Dockerfile. If the library proves inadequate against a real server, this
 * file is the whole blast radius of a swap.
 *
 * invariant: callers hand in share-relative normalized Unix paths. They are
 * joined under root_path (containment re-verified) and only then translated
 * to the backslash-relative form SMB speaks.
 *
 * vendor: the library's errors carry NT status codes as `code`.
 * STATUS_ACCESS_DENIED is the server saying no, not the call breaking.
 *
 * vendor: the library's own .d.ts under-declares its stat objects (size is
 * present at runtime, absent from the types), so fields are read through
 * runtime predicates rather than trusted declarations.
 */

import SMB2 from '@tryjsky/v9u-smb2';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { BackendError, ShareBackend } from './backend';
import type { ShareCredentials } from './credentials';
import { joinUnder } from './paths';
import {
  CONNECT_TIMEOUT_MS,
  OP_TIMEOUT_MS,
  OperationTimeout,
  TRANSFER_TIMEOUT_MS,
  withTimeout,
} from './limits';
import type { RawEntry, ShareSummary } from './types';
import { isRecord } from '@renkei/guards';

function fieldNumber(value: unknown, key: string): number | null {
  if (!isRecord(value)) return null;
  const field = value[key];
  return typeof field === 'number' && Number.isFinite(field) ? field : null;
}

function fieldDate(value: unknown, key: string): Date | null {
  if (!isRecord(value)) return null;
  const field = value[key];
  return field instanceof Date ? field : null;
}

function isDirectoryStat(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const probe = value.isDirectory;
  if (typeof probe !== 'function') return false;
  try {
    return probe.call(value) === true;
  } catch {
    return false;
  }
}

function mapError(operation: string, cause: unknown): { kind: BackendError; message: string } {
  if (cause instanceof OperationTimeout) {
    return { kind: 'timeout', message: cause.message };
  }
  const code = isRecord(cause) && typeof cause.code === 'string' ? cause.code : '';
  const message = cause instanceof Error ? `${operation}: ${cause.message}` : `${operation} failed`;
  switch (code) {
    case 'STATUS_OBJECT_NAME_NOT_FOUND':
    case 'STATUS_OBJECT_PATH_NOT_FOUND':
    case 'STATUS_NO_SUCH_FILE':
      return { kind: 'not_found', message };
    case 'STATUS_ACCESS_DENIED':
    case 'STATUS_LOGON_FAILURE':
    case 'STATUS_USER_SESSION_DELETED':
      return { kind: 'access_denied', message };
    case 'STATUS_OBJECT_NAME_COLLISION':
      return { kind: 'exists', message };
    case 'STATUS_DIRECTORY_NOT_EMPTY':
      return { kind: 'not_empty', message };
    default:
      return code.startsWith('STATUS_')
        ? { kind: 'protocol', message }
        : { kind: 'connection', message };
  }
}

/** example: '/a/b' (already joined under root) becomes 'a\\b'; the share root is ''. */
function toSmbRelative(joined: string): string {
  return joined === '/' ? '' : joined.slice(1).replace(/\//g, '\\');
}

/**
 * vendor: a loaded server may answer any request with STATUS_PENDING, SMB2's
 * async interim response, meaning "the real answer follows". The library
 * treats it as a terminal error instead of waiting, and when the real
 * response arrives later the connection's dispatch state is left wedged:
 * every subsequent request on that client times out. Both were found by
 * stress-testing concurrent sessions against a real samba.
 *
 * why: so on STATUS_PENDING the client is discarded, a fresh one connects,
 * and the request is reissued. Every operation here is safe to reissue:
 * reads are pure, mkdir converges, and writes open with FILE_OVERWRITE_IF.
 */
const PENDING_RETRIES = 3;
const PENDING_RETRY_DELAY_MS = 150;

/**
 * vendor: the library opens every file with FILE_SHARE_NONE, so a handle
 * left dangling on a wedged connection (whose CREATE landed server-side
 * before the wedge) blocks the very retry that follows with
 * STATUS_SHARING_VIOLATION. The stale handle dies when the old socket
 * closes, which the retry's disconnect forces. STATUS_PENDING is retried per
 * the note on PENDING_RETRIES.
 */
function isRetryableStatus(cause: unknown): boolean {
  return (
    isRecord(cause) &&
    (cause.code === 'STATUS_PENDING' || cause.code === 'STATUS_SHARING_VIOLATION')
  );
}

/** vendor: the library's .d.ts does not declare the client's `socket`. */
function destroySocket(client: unknown): void {
  if (!isRecord(client)) return;
  const socket = client.socket;
  if (!isRecord(socket) || typeof socket.destroy !== 'function') return;
  try {
    socket.destroy();
  } catch {
    // why: a socket that cannot even be destroyed is already gone.
  }
}

export function openSmbBackend(
  share: ShareSummary,
  credentials: ShareCredentials
): Result<ShareBackend, BackendError> {
  if (credentials.protocol !== 'smb') {
    return err('protocol' as const, { message: 'Stored credential is not an SMB credential.' });
  }
  if (!share.shareName) {
    return err('protocol' as const, { message: 'SMB share has no share name configured.' });
  }

  const makeClient = () =>
    new SMB2({
      share: `\\\\${share.host}\\${share.shareName}`,
      domain: credentials.domain ?? '',
      username: credentials.username,
      password: credentials.password,
      ...(share.port !== null ? { port: share.port } : {}),
      // why: the client dials lazily and re-dials as needed; this keeps idle
      // sessions from lingering long past their one tool call.
      autoCloseTimeout: CONNECT_TIMEOUT_MS,
    });
  let client = makeClient();

  /**
   * vendor: the interim response can also be swallowed entirely, leaving the
   * request unresolved and the client's dispatch state poisoned for
   * everything after it. So a timeout is a second spelling of STATUS_PENDING
   * and also gets a fresh connection and a reissue.
   *
   * why: pending retries a few times (cheap, definitely transient). A
   * timeout retries twice: it may equally mean the server is simply down,
   * and each attempt costs the full window, so the budget stays small, but
   * under heavy CPU contention a healthy server can miss two windows in a
   * row.
   */
  async function run<T>(operation: string, ms: number, work: (c: SMB2) => Promise<T>): Promise<T> {
    let lastCause: unknown;
    let timeouts = 0;
    for (let attempt = 0; attempt <= PENDING_RETRIES; attempt += 1) {
      if (attempt > 0) {
        // vendor: disconnect() only socket.end()s, a graceful FIN a wedged
        // connection can sit in for ages, during which the server keeps the
        // session and its dangling open handles alive, and every retry's
        // CREATE queues behind them as more STATUS_PENDING. Destroying the
        // socket makes the server tear the session and its handles down now,
        // which is the whole point of retrying on a fresh connection.
        try {
          client.disconnect();
        } catch {
          // why: the wedged client may not even close cleanly.
        }
        destroySocket(client);
        client = makeClient();
        await new Promise((resolveDelay) =>
          setTimeout(resolveDelay, PENDING_RETRY_DELAY_MS * attempt)
        );
      }
      try {
        return await withTimeout(operation, ms, work(client));
      } catch (cause) {
        if (cause instanceof OperationTimeout) {
          timeouts += 1;
          if (timeouts > 2) throw cause;
        } else if (!isRetryableStatus(cause)) {
          throw cause;
        }
        lastCause = cause;
      }
    }
    throw lastCause;
  }

  function resolve(path: string): Result<string, BackendError> {
    const joined = joinUnder(share.rootPath, path);
    if (!joined.ok) {
      return err('access_denied' as const, { message: 'Path escapes the share root.' });
    }
    return ok(toSmbRelative(joined.val));
  }

  const backend: ShareBackend = {
    async list(path) {
      const target = resolve(path);
      if (!target.ok) return target;
      try {
        const listed: unknown = await run('smb readdir', OP_TIMEOUT_MS, (c) =>
          c.readdir(target.val, { stats: true })
        );
        const entries: RawEntry[] = [];
        if (Array.isArray(listed)) {
          for (const item of listed) {
            const name = isRecord(item) && typeof item.name === 'string' ? item.name : null;
            if (!name) continue;
            const dir = isDirectoryStat(item);
            entries.push({
              name,
              kind: dir ? 'dir' : 'file',
              size: dir ? null : fieldNumber(item, 'size'),
              modifiedAt: fieldDate(item, 'mtime'),
            });
          }
        }
        return ok(entries);
      } catch (cause) {
        const info = mapError('readdir', cause);
        return err(info.kind, { message: info.message });
      }
    },

    async stat(path) {
      const target = resolve(path);
      if (!target.ok) return target;
      // why: the share root itself has no open-able parent entry; it is a
      // directory by definition.
      if (target.val === '') {
        return ok({ name: '', kind: 'dir', size: null, modifiedAt: null });
      }
      try {
        const stats: unknown = await run('smb stat', OP_TIMEOUT_MS, (c) => c.stat(target.val));
        const dir = isDirectoryStat(stats);
        const name = path.slice(path.lastIndexOf('/') + 1);
        return ok({
          name,
          kind: dir ? 'dir' : 'file',
          size: dir ? null : fieldNumber(stats, 'size'),
          modifiedAt: fieldDate(stats, 'mtime'),
          // vendor: SMB2 reports a creation time; ownership would need a
          // security descriptor query this library does not make.
          createdAt: fieldDate(stats, 'birthtime'),
          owner: null,
          group: null,
        });
      } catch (cause) {
        const info = mapError('stat', cause);
        return err(info.kind, { message: info.message });
      }
    },

    async read(path, maxBytes) {
      const target = resolve(path);
      if (!target.ok) return target;
      const before = await backend.stat(path);
      if (!before.ok) return before;
      if (before.val.kind === 'dir') {
        return err('protocol' as const, { message: 'Cannot read a directory as a file.' });
      }
      if (before.val.size !== null && before.val.size > maxBytes) {
        return err('too_large' as const, {
          message: `File is ${before.val.size} bytes; the limit here is ${maxBytes}.`,
        });
      }
      try {
        const content = await run('smb readFile', TRANSFER_TIMEOUT_MS, (c) =>
          c.readFile(target.val)
        );
        if (content.byteLength > maxBytes) {
          return err('too_large' as const, {
            message: `File is ${content.byteLength} bytes; the limit here is ${maxBytes}.`,
          });
        }
        return ok(new Uint8Array(content));
      } catch (cause) {
        const info = mapError('readFile', cause);
        return err(info.kind, { message: info.message });
      }
    },

    async write(path, bytes) {
      const target = resolve(path);
      if (!target.ok) return target;
      try {
        // vendor: 'w' is FILE_OVERWRITE_IF. The library's default is 'wx'
        // (exclusive create), which would refuse to overwrite an existing
        // file, and would also collide with this operation's own first attempt
        // when a STATUS_PENDING retry reissues it. The options type
        // under-declares `flags`, hence the widened variable rather than a
        // literal.
        const overwrite: { encoding?: null; flags: string } = { flags: 'w' };
        await run('smb writeFile', TRANSFER_TIMEOUT_MS, (c) =>
          c.writeFile(target.val, Buffer.from(bytes), overwrite)
        );
        return ok(undefined);
      } catch (cause) {
        const info = mapError('writeFile', cause);
        return err(info.kind, { message: info.message });
      }
    },

    async writeAt(path, offset, bytes) {
      const target = resolve(path);
      if (!target.ok) return target;
      try {
        // vendor: 'w' makes the file or empties it (FILE_OVERWRITE_IF); 'r+'
        // opens the one that is there (FILE_OPEN). The handle is closed when
        // the stream ends, so a reissue after a wedge opens its own.
        const options = { flags: offset === 0 ? 'w' : 'r+', start: offset };
        await run('smb write at offset', TRANSFER_TIMEOUT_MS, async (c) => {
          const stream = await c.createWriteStream(target.val, options);
          await new Promise<void>((done, failed) => {
            stream.once('error', failed);
            stream.end(Buffer.from(bytes), () => done());
          });
        });
        return ok(undefined);
      } catch (cause) {
        const info = mapError('writeFile', cause);
        return err(info.kind, { message: info.message });
      }
    },

    async mkdir(path) {
      const target = resolve(path);
      if (!target.ok) return target;
      try {
        await run('smb mkdir', OP_TIMEOUT_MS, (c) => c.mkdir(target.val));
        return ok(undefined);
      } catch (cause) {
        const info = mapError('mkdir', cause);
        return err(info.kind, { message: info.message });
      }
    },

    async remove(path, kind) {
      const target = resolve(path);
      if (!target.ok) return target;
      if (target.val === '') {
        return err('protocol' as const, { message: 'Refusing to remove the share root.' });
      }
      try {
        await run('smb remove', OP_TIMEOUT_MS, (c) =>
          kind === 'dir' ? c.rmdir(target.val) : c.unlink(target.val)
        );
        return ok(undefined);
      } catch (cause) {
        const info = mapError('remove', cause);
        // invariant: convergent by contract: the desired end state is
        // "absent".
        //
        // why: a not_found here usually means a STATUS_PENDING retry
        // reissued a remove whose first attempt had already landed. Callers
        // stat first (they need the kind), so a genuinely-missing target is
        // their answer to give.
        if (info.kind === 'not_found') return ok(undefined);
        return err(info.kind, { message: info.message });
      }
    },

    async rename(fromPath, toPath) {
      const from = resolve(fromPath);
      if (!from.ok) return from;
      const to = resolve(toPath);
      if (!to.ok) return to;
      if (from.val === '' || to.val === '') {
        return err('protocol' as const, { message: 'Refusing to rename the share root.' });
      }

      // why: never clobber. The destination is probed first so every server
      // answers uniformly, then renamed without replace so a race still
      // refuses.
      const collision = await backend.stat(toPath);
      if (collision.ok) {
        return err('exists' as const, { message: `"${toPath}" already exists.` });
      }
      if (collision.err.type !== 'not_found') return collision;

      try {
        await run('smb rename', OP_TIMEOUT_MS, (c) =>
          c.rename(from.val, to.val, { replace: false })
        );
        return ok(undefined);
      } catch (cause) {
        const info = mapError('rename', cause);
        if (info.kind === 'not_found') {
          // why: a retried rename whose first attempt landed reports
          // not_found on the source; the destination existing now is the
          // disambiguation.
          const healed = await backend.stat(toPath);
          if (healed.ok) return ok(undefined);
        }
        return err(info.kind, { message: info.message });
      }
    },

    async close() {
      try {
        client.disconnect();
      } catch {
        // why: closing a session that already died is not an event.
      }
    },
  };

  return ok(backend);
}
