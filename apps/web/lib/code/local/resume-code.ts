/**
 * A chat's resume code: the short handle the Renkei CLI is given to pick
 * a local code project's chat up again (`renkei resume 1a2b3c4d`), after
 * the CLI was closed, on another day, or from another terminal.
 *
 * It is the head of the chat's id, the way a commit is named by the head
 * of its hash: nothing more to store, the page and the CLI derive the
 * same one, and it is unique in practice within one project. The CLI
 * looks it up inside the project of the folder it is in
 * (`GET /api/code/local/projects/[projectId]/chats/[code]`), among the
 * person's own chats; should two share a head, the answer says so and a
 * longer head tells them apart. It grants nothing: it only names a chat
 * to someone who may already continue it.
 *
 * Pure: the page renders from it in the browser.
 */

export const RESUME_CODE_LENGTH = 8;

const CODE = /^[0-9a-f]{8,32}$/;

/** A chat id without its dashes, as a code is matched against it. */
function compact(chatId: string): string {
  return chatId.replace(/-/g, '').toLowerCase();
}

export function resumeCodeOf(chatId: string): string {
  return compact(chatId).slice(0, RESUME_CODE_LENGTH);
}

/** What a person typed, as a code: case and dashes forgiven; null when it is not one. */
export function parseResumeCode(typed: string): string | null {
  const code = compact(typed.trim());
  return CODE.test(code) ? code : null;
}

export type ResumeMatch<T> =
  | { found: 'one'; chat: T }
  | { found: 'none' }
  /** More than one chat starts so: a longer code is needed. */
  | { found: 'several'; count: number };

export function matchResumeCode<T extends { id: string }>(
  chats: readonly T[],
  code: string
): ResumeMatch<T> {
  const matches = chats.filter((chat) => compact(chat.id).startsWith(code));
  const [chat] = matches;
  if (!chat) return { found: 'none' };
  return matches.length === 1
    ? { found: 'one', chat }
    : { found: 'several', count: matches.length };
}
