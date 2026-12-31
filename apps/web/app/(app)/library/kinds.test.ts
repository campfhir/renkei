/**
 * The kinds are written in one file and the sources search accepts in
 * another; this holds them together.
 */

import { KNOWLEDGE_SOURCE_NAMES } from '@/lib/mcp-tools/knowledge';
import { LIVE_SOURCES } from '@/lib/library/live-search';
import {
  LIBRARY_KINDS,
  asksIndex,
  kindOfLive,
  kindOfSource,
  liveOfKinds,
  sourcesOfKinds,
} from './kinds';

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
    expect(sourcesOfKinds(['tickets', 'notes'])).toEqual(['jira', 'notes']);
    expect(liveOfKinds(['tickets'])).toEqual(['jira']);
    expect(liveOfKinds(['notes'])).toEqual([]);
  });

  it('a file is a file wherever it is kept: a library, a OneDrive, a network share or an upload', () => {
    expect(['sharepoint', 'onedrive', 'files', 'shares'].map(kindOfSource)).toEqual([
      'files',
      'files',
      'files',
      'files',
    ]);
    expect(kindOfLive('microsoft')).toBe('files');
  });

  it('a meeting is on the calendar or one Zoom kept; a message is WebEx’s or Teams’', () => {
    expect(kindOfSource('zoom')).toBe('meetings');
    expect(kindOfLive('events')).toBe('meetings');
    expect(kindOfSource('webex')).toBe('messages');
    expect(kindOfLive('teams')).toBe('messages');
  });

  it('mail is live only: with nothing else chosen the index is not asked', () => {
    expect(liveOfKinds(['mail'])).toEqual(['mail']);
    expect(asksIndex(['mail'])).toBe(false);
    expect(asksIndex(['meetings'])).toBe(true);
    expect(asksIndex(['mail', 'tickets'])).toBe(true);
    expect(asksIndex([])).toBe(true);
  });

  it('a source says which kind it is', () => {
    expect(kindOfSource('notes')).toBe('notes');
    expect(kindOfSource('outlook')).toBeNull();
  });
});
