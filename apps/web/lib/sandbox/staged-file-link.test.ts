/** The link to a staged file: what a card offers, and what the route reads back. */

import { stagedFileLink, stagedFilePlaceOf } from './staged-file-link';

const placeOf = (link: string | null) => stagedFilePlaceOf(new URL(link ?? '').searchParams);

describe('stagedFileLink', () => {
  it('links to the file in the scratch space it was staged in', () => {
    expect(stagedFileLink('https://renkei.example/', 'f1', { scope: 'chat:c1' })).toBe(
      'https://renkei.example/api/sandbox/files/f1?scope=chat%3Ac1'
    );
  });

  it("links to the person's own scratch space with nothing more than the file", () => {
    expect(stagedFileLink('https://renkei.example', 'f1', {})).toBe(
      'https://renkei.example/api/sandbox/files/f1'
    );
  });

  it('offers no link where the deployment does not know its public address', () => {
    expect(stagedFileLink(undefined, 'f1', { scope: 'chat:c1' })).toBeNull();
  });

  it('says a place the route reads back the same', () => {
    const place = { scope: 'project:p-1', agentId: 'a-1' };
    expect(placeOf(stagedFileLink('https://renkei.example', 'f1', place))).toEqual(place);
    expect(placeOf(stagedFileLink('https://renkei.example', 'f1', {}))).toEqual({});
  });
});

describe('stagedFilePlaceOf', () => {
  it('refuses a scope or an agent that is not shaped like one', () => {
    expect(stagedFilePlaceOf(new URLSearchParams({ scope: 'somebody else' }))).toBeNull();
    expect(stagedFilePlaceOf(new URLSearchParams({ scope: 'chat:' }))).toBeNull();
    expect(stagedFilePlaceOf(new URLSearchParams({ agent: '../x' }))).toBeNull();
  });
});
