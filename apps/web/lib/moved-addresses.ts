/**
 * Pages that moved, and where each went: Connectors, Prompt libraries and
 * Memory into Preferences, and My usage and the activity log into the one
 * Activity page. next.config.ts answers each old address with a redirect
 * to the new one, so a bookmark, a link in an old notification and a
 * connect that was started before the move all still land. The query is
 * carried over by the redirect, and the browser keeps the `#place`.
 *
 * Not permanent redirects: a browser remembers those for good, and an
 * address may yet be given back.
 */

export interface MovedAddress {
  source: string;
  destination: string;
  permanent: false;
}

const MOVES: readonly (readonly [from: string, to: string])[] = [
  ['/connectors', '/preferences/connectors'],
  ['/chat/prompts', '/preferences/prompts'],
  ['/chat/prompts/:libraryId', '/preferences/prompts/:libraryId'],
  ['/chat/memory', '/preferences/memory'],
  ['/utilization', '/activity'],
  ['/logs', '/activity/log'],
];

export const MOVED_ADDRESSES: readonly MovedAddress[] = MOVES.map(([source, destination]) => ({
  source,
  destination,
  permanent: false,
}));
