/**
 * How a file reaches an upload slot: which slots may be minted for a
 * large file, and what the page does with a file of a given size.
 */

import { slotLimit, slotRoute, slotStreams } from './slot-plan';

const MIB = 1_048_576;
const limits = { direct: 100 * MIB, largest: 500_000 * MIB };

it('a share and a drive folder take a file in pieces; a form destination does not', () => {
  expect(slotStreams('fileshare-file')).toBe(true);
  expect(slotStreams('onedrive-document')).toBe(true);
  expect(slotStreams('sharepoint-document')).toBe(true);
  expect(slotStreams('jira-attachment')).toBe(false);
  expect(slotStreams('onbase-document')).toBe(false);
});

it('a streaming slot is minted up to the largest upload, any other up to the direct limit', () => {
  expect(slotLimit('fileshare-file', limits)).toBe(limits.largest);
  expect(slotLimit('jira-attachment', limits)).toBe(limits.direct);
  // A largest upload set under the direct limit does not shrink a slot.
  expect(slotLimit('fileshare-file', { direct: 100, largest: 10 })).toBe(100);
});

describe('what the page does with a file', () => {
  const share = { kind: 'fileshare-file', maxBytes: limits.largest };
  const jira = { kind: 'jira-attachment', maxBytes: limits.direct };

  it('sends one within the direct limit in one request', () => {
    expect(slotRoute(share, limits.direct, limits.direct)).toEqual({ how: 'one-request' });
    expect(slotRoute(jira, 5, limits.direct)).toEqual({ how: 'one-request' });
  });

  it('sends a larger one in parts, where the destination streams', () => {
    expect(slotRoute(share, limits.direct + 1, limits.direct)).toEqual({ how: 'parts' });
  });

  it('refuses an empty file, and one over what the slot was minted for', () => {
    expect(slotRoute(share, 0, limits.direct)).toEqual({ how: 'refused', why: 'empty' });
    expect(slotRoute(share, limits.largest + 1, limits.direct)).toEqual({
      how: 'refused',
      why: 'too-large',
    });
    expect(slotRoute(jira, limits.direct + 1, limits.direct)).toEqual({
      how: 'refused',
      why: 'too-large',
    });
  });

  it('refuses a large file for a form destination even on a slot minted too generously', () => {
    const generous = { kind: 'jira-attachment', maxBytes: limits.largest };
    expect(slotRoute(generous, limits.direct + 1, limits.direct)).toEqual({
      how: 'refused',
      why: 'too-large',
    });
  });
});
