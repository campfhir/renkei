/**
 * A local code space's code pane: the routes under
 * `/api/code/local/spaces/[spaceId]/chats/[chatId]/` answer what a
 * repository's chat's code pane routes answer (`tree`, `files`, `diff`,
 * `commit`, `push`), so the one pane serves both kinds of space. Each is a
 * call the page makes on the viewer's own machine (files.ts `pageCall`),
 * sealed while in flight and kept nowhere after; the CLI answers it in
 * the space folder with the person's own git (pane-parse.ts).
 *
 * Every chat of a local space works in the one folder on its owner's
 * machine, so the chat in the path only says whose pane it is: its owner
 * reads and writes there; nobody else's machine holds those files.
 */

import { resolveChatAccess } from '@/lib/chat/access';
import { pageCall, type PageTool } from './files';
import { parseFile, parseWritten, type FilesAnswer } from './files-parse';
import {
  parseCommitted,
  parseDeleted,
  parseDiff,
  parseMade,
  parseMoved,
  parsePaneRefusal,
  parsePushed,
  parseState,
  parseTree,
} from './pane-parse';

export * from './pane-parse';

/** How long a push may wait on the network, as the CLI's own git waits. */
const PUSH_WAIT_MS = 300_000;

async function paneCall<T>(
  subject: string,
  spaceId: string,
  chatId: string,
  tool: PageTool,
  input: Record<string, unknown>,
  parse: (text: string) => T | null,
  waitMs?: number
): Promise<FilesAnswer<T>> {
  const access = await resolveChatAccess(subject, chatId);
  if (!access || access.chat.spaceId !== spaceId || access.role !== 'owner') {
    return { ok: false, err: { status: 404, code: 'not-found', message: 'Not found' } };
  }
  return pageCall(subject, spaceId, tool, input, parse, {
    refusal: parsePaneRefusal,
    ...(waitMs ? { waitMs } : {}),
  });
}

export interface PaneTarget {
  subject: string;
  spaceId: string;
  chatId: string;
}

export function paneTree(target: PaneTarget, path: string) {
  return paneCall(target.subject, target.spaceId, target.chatId, 'fs_tree', { path }, (text) =>
    parseTree(text, path)
  );
}

export function paneState(target: PaneTarget) {
  return paneCall(target.subject, target.spaceId, target.chatId, 'git_state', {}, parseState);
}

export function paneDiff(
  target: PaneTarget,
  input: { context: number; paths: string[]; statOnly: boolean }
) {
  return paneCall(target.subject, target.spaceId, target.chatId, 'git_diff', input, parseDiff);
}

export function paneCreate(target: PaneTarget, input: { path: string; kind: 'file' | 'dir' }) {
  return paneCall(target.subject, target.spaceId, target.chatId, 'fs_create', input, parseMade);
}

export function paneMove(target: PaneTarget, input: { from: string; to: string }) {
  return paneCall(target.subject, target.spaceId, target.chatId, 'fs_move', input, parseMoved);
}

export function paneDelete(target: PaneTarget, path: string) {
  return paneCall(
    target.subject,
    target.spaceId,
    target.chatId,
    'fs_delete',
    { path },
    parseDeleted
  );
}

export function paneCommit(
  target: PaneTarget,
  input: { message: string; paths: string[]; newBranch?: string }
) {
  return paneCall(
    target.subject,
    target.spaceId,
    target.chatId,
    'git_commit',
    input,
    parseCommitted
  );
}

export function panePush(target: PaneTarget, input: { branch?: string }) {
  return paneCall(
    target.subject,
    target.spaceId,
    target.chatId,
    'git_push',
    input,
    parsePushed,
    PUSH_WAIT_MS
  );
}

/** A file read or saved through the pane: the Files tab's own tools, behind the same owner check. */
export function paneRead(target: PaneTarget, path: string) {
  return paneCall(target.subject, target.spaceId, target.chatId, 'fs_read', { path }, parseFile);
}

export function paneWrite(
  target: PaneTarget,
  input: { path: string; content: string; base: string }
) {
  return paneCall(target.subject, target.spaceId, target.chatId, 'fs_write', input, parseWritten);
}
