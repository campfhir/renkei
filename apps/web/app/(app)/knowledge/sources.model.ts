/**
 * Which of a person's connections can add sources to knowledge: the Sources
 * tab shows one manager for each. A connection the person does not hold
 * offers nothing here; they connect it on Connectors first.
 */

import type { WatchProvider } from './watch-manager';

/** What the page knows of the person's grants, by the connection each manager reads through. */
export interface SourceConnections {
  jira: boolean;
  confluence: boolean;
  /** The Microsoft grant's scopes, null on a grant from before scopes were recorded; no grant, no entry. */
  microsoft?: { scopes: string[] | null };
}

export interface IndexableSource {
  provider: WatchProvider;
  title: string;
}

/**
 * SharePoint's library picker needs Sites.Read.All on the grant: without
 * it listing sites and the background sweep can only end in a 403. A grant
 * from before scopes were recorded is offered it, and the picker's own
 * error does the explaining.
 */
function readsSharePoint(microsoft: SourceConnections['microsoft']): boolean {
  if (!microsoft) return false;
  return microsoft.scopes === null || microsoft.scopes.includes('Sites.Read.All');
}

/** The managers the Sources tab shows, in the order it shows them. */
export function indexableSources(connections: SourceConnections): IndexableSource[] {
  const sources: IndexableSource[] = [];
  if (connections.jira) sources.push({ provider: 'jira', title: 'Jira' });
  if (connections.confluence) sources.push({ provider: 'confluence', title: 'Confluence' });
  if (readsSharePoint(connections.microsoft)) {
    sources.push({ provider: 'sharepoint', title: 'SharePoint' });
  }
  return sources;
}
