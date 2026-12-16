/**
 * why: `@` is a bot's (agent-mention.model.ts), in a code space as anywhere
 * else, so paths take `#` and the two lists never answer the same key.
 *
 * example: taking a row leaves `#path ` in the box, `#"my file.ts" ` when
 * the path has a space in it.
 */

/** invariant: the CLI's box uses the same sign. */
export const PATH_SIGN = '#';

export interface PathMention {
  /** invariant: where the sign is in the text. */
  start: number;
  /** invariant: what follows the sign, up to the caret. */
  query: string;
  /** why: the caret, so the replacement knows where the query ends. */
  end: number;
  /** invariant: opened with `#"`, so the spaces typed since are part of the path. */
  quoted: boolean;
}

function startsWord(text: string, at: number): boolean {
  return at === 0 || /\s/.test(text[at - 1]!);
}

/**
 * invariant: the caret is in a path after the sign at a word's start with
 * no space since, or after `#"` at a word's start with no closing quote
 * since.
 */
export function pathMentionAt(text: string, caret: number): PathMention | null {
  const before = text.slice(0, caret);
  const open = before.lastIndexOf(`${PATH_SIGN}"`);
  if (open >= 0 && startsWord(before, open)) {
    const query = before.slice(open + 2);
    if (!/["\n]/.test(query)) return { start: open, query, end: caret, quoted: true };
  }
  const at = before.lastIndexOf(PATH_SIGN);
  if (at < 0 || !startsWord(before, at)) return null;
  const query = before.slice(at + 1);
  if (/\s/.test(query)) return null;
  return { start: at, query, end: caret, quoted: false };
}

/**
 * why: after `#` and only digits Enter does not take the row. That is an
 * issue's number, and Enter sends the message. Tab still takes the row.
 */
export function enterTakesPath(mention: PathMention): boolean {
  return mention.quoted || !/^\d+$/.test(mention.query);
}

/** invariant: a path with a space in it is written in quotes. */
export function writtenPath(path: string): string {
  return /\s/.test(path) ? `${PATH_SIGN}"${path}"` : `${PATH_SIGN}${path}`;
}

export function withPath(
  text: string,
  mention: PathMention,
  path: string
): { text: string; caret: number } {
  const inserted = `${writtenPath(path)} `;
  return {
    text: text.slice(0, mention.start) + inserted + text.slice(mention.end),
    caret: mention.start + inserted.length,
  };
}

export function splitMatch(path: string, query: string): [string, string, string] {
  if (!query) return [path, '', ''];
  const index = path.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return [path, '', ''];
  return [
    path.slice(0, index),
    path.slice(index, index + query.length),
    path.slice(index + query.length),
  ];
}
