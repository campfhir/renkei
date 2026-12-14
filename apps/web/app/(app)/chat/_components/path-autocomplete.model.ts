/**
 * The code composer's path list, as rules: `#` at a word's start opens a
 * list of the repository's paths, what follows it narrows the list, and
 * taking a row leaves `#path ` in the box. `@` is a bot's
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
}

/** The path the caret is in, if it is in one: the sign at a word's start, no space since. */
export function pathMentionAt(text: string, caret: number): PathMention | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf(PATH_SIGN);
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1]!)) return null;
  const query = before.slice(at + 1);
  if (/\s/.test(query)) return null;
  return { start: at, query, end: caret };
}

/** The box once a row is taken: the path in place of what was typed, and where the caret goes. */
export function withPath(
  text: string,
  mention: PathMention,
  path: string
): { text: string; caret: number } {
  const inserted = `${PATH_SIGN}${path} `;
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
