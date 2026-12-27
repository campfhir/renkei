import { formatTokens, parseTokenCount } from './format-tokens';

describe('formatTokens', () => {
  it('moves up a unit at each thousand, through billions and trillions', () => {
    expect(
      [999, 1_500, 2_300_000, 4_091_100_000, 1_000_000_000_000, 2_340_000_000_000].map(formatTokens)
    ).toEqual(['999', '1.5k', '2.3M', '4.1B', '1.0T', '2.3T']);
  });
});

describe('parseTokenCount', () => {
  it('reads k and m suffixes', () => {
    expect(parseTokenCount('200k')).toBe(200_000);
    expect(parseTokenCount('1m')).toBe(1_000_000);
    expect(parseTokenCount('1.5M')).toBe(1_500_000);
    expect(parseTokenCount(' 128K ')).toBe(128_000);
  });

  it('reads decimals with a scale, rounded to whole tokens', () => {
    expect(parseTokenCount('1.5k')).toBe(1_500);
    expect(parseTokenCount('2.34k')).toBe(2_340);
    expect(parseTokenCount('5.56m')).toBe(5_560_000);
    expect(parseTokenCount('.5k')).toBe(500);
    expect(parseTokenCount('0.5m')).toBe(500_000);
    expect(parseTokenCount('1.0005k')).toBe(1_001);
    expect(parseTokenCount('1.23456789m')).toBe(1_234_568);
  });

  it('reads plain and comma-grouped numbers', () => {
    expect(parseTokenCount('200000')).toBe(200_000);
    expect(parseTokenCount('200,000')).toBe(200_000);
  });

  it('refuses what is not a positive token count', () => {
    for (const input of ['', 'abc', '-5k', '0', '0k', '1.5', '2x', 'k', '1mm']) {
      expect(parseTokenCount(input)).toBeNull();
    }
  });
});
