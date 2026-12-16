/**
 * example: `renkei resume 1a2b3c4d` picks a local code space's chat up again
 * after the CLI was closed, on another day, or from another terminal.
 *
 * why: the code is the head of the chat's id, the way a commit is named by
 * the head of its hash. There is nothing more to store, the page and the CLI
 * derive the same one, and it is unique in practice within one space. The CLI
 * looks it up inside the space of the folder it is in (`GET
 * /api/code/local/spaces/[spaceId]/chats/[code]`), among the person's own
 * chats; should two share a head, the answer says so and a longer head tells
 * them apart.
 *
 * security: it grants nothing. It only names a chat to someone who may
 * already continue it.
 *
 * invariant: pure; the page renders from it in the browser.
 */

export const RESUME_CODE_LENGTH = 8;

const CODE = /^[0-9a-f]{8,32}$/;

function compact(chatId: string): string {
  return chatId.replace(/-/g, '').toLowerCase();
}

export function resumeCodeOf(chatId: string): string {
  return compact(chatId).slice(0, RESUME_CODE_LENGTH);
}

/** invariant: case and dashes are forgiven; null when it is not a code. */
export function parseResumeCode(typed: string): string | null {
  const code = compact(typed.trim());
  return CODE.test(code) ? code : null;
}

export type ResumeMatch<T> =
  | { found: 'one'; chat: T }
  | { found: 'none' }
  /** invariant: more than one chat starts so, and a longer code is needed. */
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
