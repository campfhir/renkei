/**
 * security: each call the page makes goes through the machine's line, as a
 * chat turn's tools do (machine.ts), with no chat. Input and answer are
 * sealed under the space's key while in flight, and nothing of the folder is
 * kept.
 *
 * vendor: the CLI answers these tools (`fs_list`, `fs_read`, `fs_write`,
 * apps/cli/internal/tools/page.go) in JSON, and keeps them to the space
 * folder.
 *
 * invariant: a save carries the checksum of the file as the page read it; a
 * file changed on the machine since is not overwritten (`conflict`).
 */

import { isString } from '@renkei/guards';
import { resolveSpaceAccess } from '@/lib/chat/access';
import { callMachine, connectedMachine } from './machine';
import {
  parseFile,
  parseListing,
  parseRefusal,
  parseWritten,
  type FilesAnswer,
  type FilesRefusal,
} from './files-parse';

export * from './files-parse';

export type PageTool =
  | 'fs_list'
  | 'fs_read'
  | 'fs_write'
  | 'fs_tree'
  | 'fs_create'
  | 'fs_move'
  | 'fs_delete'
  | 'git_state'
  | 'git_diff'
  | 'git_commit'
  | 'git_push';

const PAGE_CALL_MS = 30_000;
const PATH_MAX = 1024;
/** invariant: the CLI holds the same limit. */
export const FILE_MAX_BYTES = 1 << 20;

/** invariant: relative to the folder, forward slashes, no `..` part and no null byte. */
export function pagePath(value: unknown): string | null {
  if (!isString(value) || value.length > PATH_MAX || value.includes('\0')) return null;
  const path = value.replace(/^\/+|\/+$/g, '');
  if (path.split('/').some((part) => part === '..')) return null;
  return path;
}

/**
 * security: refused when the viewer cannot open the space, or no machine of
 * theirs is connected to it.
 */
export async function pageCall<T>(
  subject: string,
  spaceId: string,
  tool: PageTool,
  input: Record<string, unknown>,
  parse: (text: string) => T | null,
  options: {
    /** invariant: the Files tab's refusal reader by default. */
    refusal?: (text: string) => FilesRefusal;
    /** why: a push waits on the network, so its wait is longer. */
    waitMs?: number;
  } = {}
): Promise<FilesAnswer<T>> {
  const space = await resolveSpaceAccess(subject, spaceId);
  if (!space) return { ok: false, err: { status: 404, code: 'not-found', message: 'Not found' } };
  if (space.cipher.unavailable) {
    return {
      ok: false,
      err: { status: 409, code: 'key', message: 'This space’s key is not available here.' },
    };
  }
  const machine = await connectedMachine(spaceId, subject);
  if (!machine) {
    return {
      ok: false,
      err: {
        status: 409,
        code: 'machine-offline',
        message: 'Your machine is not connected. Start the Renkei CLI in the space’s folder.',
      },
    };
  }
  const answered = await callMachine({
    machine,
    chatId: null,
    cipher: space.cipher,
    tool,
    input,
    waitMs: options.waitMs ?? PAGE_CALL_MS,
  });
  const text = answered.content.map((part) => (part.type === 'text' ? part.text : '')).join('');
  if (answered.isError) return { ok: false, err: (options.refusal ?? parseRefusal)(text) };
  const value = parse(text);
  if (value === null) {
    return {
      ok: false,
      err: {
        status: 502,
        code: 'refused',
        message: 'Your machine’s Renkei CLI did not answer as expected; it may need updating.',
      },
    };
  }
  return { ok: true, val: value };
}

export function listFolder(subject: string, spaceId: string, path: string) {
  return pageCall(subject, spaceId, 'fs_list', { path }, parseListing);
}

export function readFile(subject: string, spaceId: string, path: string) {
  return pageCall(subject, spaceId, 'fs_read', { path }, parseFile);
}

/** invariant: `base` is the checksum of the file as the page read it; empty for a new file. */
export function writeFile(
  subject: string,
  spaceId: string,
  input: { path: string; content: string; base: string }
) {
  return pageCall(subject, spaceId, 'fs_write', input, parseWritten);
}
