/**
 * The words of a search that say what it is about. Filler words are what
 * the index's own parser drops; a tool asked live gets the query without
 * them, and the page does not mark them.
 */

const FILLER = new Set([
  'and',
  'are',
  'but',
  'for',
  'from',
  'has',
  'have',
  'not',
  'that',
  'the',
  'this',
  'was',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'will',
  'with',
  'you',
  'your',
]);

export function isFiller(word: string): boolean {
  return FILLER.has(word.toLowerCase());
}

/**
 * A query with its filler words taken out, for a tool that reads every
 * word as one to find. Anything that is not a plain word (`from:ann`, an
 * uppercase AND) is left as typed, and so is a query with a quoted phrase
 * or one that would have nothing left.
 */
export function withoutFiller(query: string): string {
  // A phrase in quotes is asked for word for word.
  if (query.includes('"')) return query.trim();
  const kept = query
    .trim()
    .split(/\s+/)
    .filter((word) => !(/^[a-z]+$/.test(word) && isFiller(word)));
  return kept.length > 0 ? kept.join(' ') : query.trim();
}
