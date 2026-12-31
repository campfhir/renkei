import { MOVED_ADDRESSES } from './moved-addresses';

const to = (source: string) => MOVED_ADDRESSES.find((move) => move.source === source)?.destination;

describe('pages that moved', () => {
  it('sends Connectors, Prompt libraries and Memory to their Preferences sections', () => {
    expect(to('/connectors')).toBe('/preferences/connectors');
    expect(to('/chat/prompts')).toBe('/preferences/prompts');
    expect(to('/chat/prompts/:libraryId')).toBe('/preferences/prompts/:libraryId');
    expect(to('/chat/memory')).toBe('/preferences/memory');
  });

  it('sends My usage and the activity log to Activity’s two tabs', () => {
    expect(to('/utilization')).toBe('/activity');
    expect(to('/logs')).toBe('/activity/log');
  });

  it('answers each old address once, and never for good', () => {
    const sources = MOVED_ADDRESSES.map((move) => move.source);
    expect(new Set(sources).size).toBe(sources.length);
    expect(MOVED_ADDRESSES.every((move) => move.permanent === false)).toBe(true);
  });
});
