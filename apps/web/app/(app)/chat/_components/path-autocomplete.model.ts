/**
 * The code composer's path list, as rules: `#` at a word's start opens a
 * list of the repository's paths, what follows it narrows the list, and
 * taking a row leaves `#path ` in the box (`#"my file.ts" ` when the path
 * has a space in it). `@` is a bot's
 * (agent-mention.model.ts), in a code space as anywhere else, so the two
 * lists never answer the same key.
 */

/** What a path in a message begins with. The CLI's box uses the same sign. */
export const PATH_SIGN = '#';

export interface PathMention {
  /** Where the sign is in the text. */
  start: number;
  /** What follows it, up to the caret. */
  query: string;
  /** The caret, so the replacement knows where the query ends. */
  end: number;
  /** Opened with `#"`: the spaces typed since are part of the path. */
  quoted: boolean;
}

function startsWord(text: string, at: number): boolean {
  return at === 0 || /\s/.test(text[at - 1]!);
}

/**
 * The path the caret is in, if it is in one: the sign at a word's start
 * and no space since, or `#"` at a word's start and no closing quote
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
 * Whether Enter takes the row. After `#` and only digits it does not:
 * that is an issue's number, and Enter sends the message. Tab still
 * takes the row.
 */
export function enterTakesPath(mention: PathMention): boolean {
  return mention.quoted || !/^\d+$/.test(mention.query);
}

/** A path as it stands in a message: one with a space in it is in quotes. */
export function writtenPath(path: string): string {
  return /\s/.test(path) ? `${PATH_SIGN}"${path}"` : `${PATH_SIGN}${path}`;
}

/** The box once a row is taken: the path in place of what was typed, and where the caret goes. */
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

/** The path split around the first place the query occurs, for highlighting. */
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
