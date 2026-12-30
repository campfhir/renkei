/**
 * The kinds are written in one file and the sources search accepts in
 * another; this holds them together.
 */

import { KNOWLEDGE_SOURCE_NAMES } from '@/lib/mcp-tools/knowledge';
import { LIVE_SOURCES } from '@/lib/library/live-search';
import { LIBRARY_KINDS, kindOfSource, liveOfKinds, sourcesOfKinds } from './kinds';

describe('the Library’s kinds', () => {
  it('every source search accepts belongs to exactly one kind, and no kind names another', () => {
    const named = LIBRARY_KINDS.flatMap((kind) => kind.sources);
    expect([...named].sort()).toEqual([...KNOWLEDGE_SOURCE_NAMES].sort());
    expect(new Set(named).size).toBe(named.length);
  });

  it('every tool asked live belongs to a kind', () => {
    expect(liveOfKinds([]).sort()).toEqual([...LIVE_SOURCES].sort());
  });

  it('no kind chosen narrows nothing and asks every tool; a kind keeps to its own', () => {
    expect(sourcesOfKinds([])).toEqual([]);
    expect(sourcesOfKinds(['tickets', 'mine'])).toEqual(['jira', 'files', 'notes']);
    expect(liveOfKinds(['tickets'])).toEqual(['jira']);
    expect(liveOfKinds(['conversations'])).toEqual([]);
  });

  it('a source says which kind it is', () => {
    expect(kindOfSource('onedrive')).toBe('documents');
    expect(kindOfSource('outlook')).toBeNull();
  });
});
