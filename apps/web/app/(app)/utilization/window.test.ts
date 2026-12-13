import {
  failingMost,
  failureKindLabel,
  formatTokens,
  granularityFor,
  periodCaption,
  resolvePeriod,
  seriesGranularity,
  tokensPerRun,
} from './window';

describe('resolvePeriod', () => {
  it('resolves known keys and falls back to 30 days', () => {
    expect(resolvePeriod('1w').days).toBe(7);
    expect(resolvePeriod('1y').days).toBe(365);
    expect(resolvePeriod('today')).toMatchObject({ days: 1, endOffsetDays: 0 });
    expect(resolvePeriod('yesterday')).toMatchObject({ days: 1, endOffsetDays: 1 });
    expect(resolvePeriod('bogus').days).toBe(30);
    expect(resolvePeriod(undefined).days).toBe(30);
  });

  it('captions a one-day window by the hour', () => {
    expect(periodCaption(resolvePeriod('today'))).toBe('Today, by hour');
    expect(periodCaption(resolvePeriod('yesterday'))).toBe('Yesterday, by hour');
    expect(periodCaption(resolvePeriod('1w'))).toBe('Over the last 7 days');
  });
});

describe('granularityFor', () => {
  it('widens with the window', () => {
    expect(granularityFor(1)).toBe('hour');
    expect(granularityFor(7)).toBe('day');
    expect(granularityFor(30)).toBe('day');
    expect(granularityFor(90)).toBe('week');
    expect(granularityFor(365)).toBe('month');
    expect(seriesGranularity(1)).toBe('hour');
    expect(seriesGranularity(7)).toBe('day');
  });
});

describe('numbers', () => {
  it('tokensPerRun divides and rounds, and is 0 with no runs', () => {
    expect(tokensPerRun(1000, 500, 4)).toBe(375);
    expect(tokensPerRun(1000, 500, 0)).toBe(0);
  });
  it('formatTokens abbreviates', () => {
    expect(formatTokens(999)).toBe('999');
    expect(formatTokens(1500)).toBe('1.5k');
    expect(formatTokens(2_300_000)).toBe('2.3M');
  });
  it('failureKindLabel speaks plainly', () => {
    expect(failureKindLabel('step_failed')).toBe('a step failed');
    expect(failureKindLabel(null)).toBe('failed');
    expect(failureKindLabel('something_new')).toBe('something new');
  });
});

describe('failingMost', () => {
  const tool = (name: string, calls: number, errors: number) => ({
    tool: name,
    connector: null,
    calls,
    errors,
  });

  it('leaves out tools that never failed and puts the most failures first', () => {
    const rows = [tool('a', 50, 0), tool('b', 10, 2), tool('c', 20, 5)];
    expect(failingMost(rows).map((row) => row.tool)).toEqual(['c', 'b']);
  });

  it('breaks a tie by the busier tool, then by name', () => {
    const rows = [tool('z', 10, 2), tool('y', 30, 2), tool('x', 10, 2)];
    expect(failingMost(rows).map((row) => row.tool)).toEqual(['y', 'x', 'z']);
  });

  it('is empty when nothing failed', () => {
    expect(failingMost([tool('a', 3, 0)])).toEqual([]);
  });
});
