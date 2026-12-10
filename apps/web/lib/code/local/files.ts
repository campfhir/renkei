/**
 * A local code project's files, for its page's Files tab: the folders
 * listed, a file read and saved, on the person's own machine. Each is a
 * call the page makes through the machine's line, as a chat turn's tools
 * do (machine.ts), with no chat: input and answer are sealed under the
 * project's key while in flight, and nothing of the folder is kept.
 *
 * The CLI answers these tools (`fs_list`, `fs_read`, `fs_write`,
 * apps/cli/internal/tools/page.go) in JSON, and keeps them to the project
 * folder. A save carries the checksum of the file as the page read it; a
 * file changed on the machine since is not overwritten (`conflict`).
 */

import { isString } from '@renkei/guards';
import { resolveProjectAccess } from '@/lib/chat/access';
import { callMachine, connectedMachine } from './machine';
import {
  parseFile,
  parseListing,
  parseRefusal,
  parseWritten,
  type FilesAnswer,
} from './files-parse';

export * from './files-parse';

/** How long a page waits for the machine to answer a call of its own. */
const PAGE_CALL_MS = 30_000;
const PATH_MAX = 1024;
/** The largest file the page shows and saves, as the CLI holds it too. */
export const FILE_MAX_BYTES = 1 << 20;

/** A path as the page sends it: relative to the folder, forward slashes, nothing odd in it. */
export function pagePath(value: unknown): string | null {
  if (!isString(value) || value.length > PATH_MAX || value.includes('\0')) return null;
  const path = value.replace(/^\/+|\/+$/g, '');
  if (path.split('/').some((part) => part === '..')) return null;
  return path;
}

/**
 * One call of the page's on the viewer's own machine for the project.
 * Refused when they cannot open the project, or no machine of theirs is
 * connected to it.
 */
async function pageCall<T>(
  subject: string,
  projectId: string,
  tool: 'fs_list' | 'fs_read' | 'fs_write',
  input: Record<string, unknown>,
  parse: (text: string) => T | null
): Promise<FilesAnswer<T>> {
  const project = await resolveProjectAccess(subject, projectId);
  if (!project) return { ok: false, err: { status: 404, code: 'not-found', message: 'Not found' } };
  if (project.cipher.unavailable) {
    return {
      ok: false,
      err: { status: 409, code: 'key', message: 'This project’s key is not available here.' },
    };
  }
  const machine = await connectedMachine(projectId, subject);
  if (!machine) {
    return {
      ok: false,
      err: {
        status: 409,
        code: 'machine-offline',
        message: 'Your machine is not connected. Start the Renkei CLI in the project’s folder.',
      },
    };
  }
  const answered = await callMachine({
    machine,
    chatId: null,
    cipher: project.cipher,
    tool,
    input,
    waitMs: PAGE_CALL_MS,
  });
  const text = answered.content.map((part) => (part.type === 'text' ? part.text : '')).join('');
  if (answered.isError) return { ok: false, err: parseRefusal(text) };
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

export function listFolder(subject: string, projectId: string, path: string) {
  return pageCall(subject, projectId, 'fs_list', { path }, parseListing);
}

export function readFile(subject: string, projectId: string, path: string) {
  return pageCall(subject, projectId, 'fs_read', { path }, parseFile);
}

/** `base` is the checksum of the file as the page read it; empty for a new file. */
export function writeFile(
  subject: string,
  projectId: string,
  input: { path: string; content: string; base: string }
) {
  return pageCall(subject, projectId, 'fs_write', input, parseWritten);
}
