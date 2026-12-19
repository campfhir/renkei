import { tokenKinds, tokenKindsSummary } from './token-kinds.model';

describe('the token bar', () => {
  it('takes the cached tokens out of the input, so the four parts add up to what was read and written', () => {
    const parts = tokenKinds({
      inputTokens: 1_000,
      outputTokens: 250,
      cacheReadInputTokens: 800,
      cacheWriteInputTokens: 150,
    });
    expect(parts.map((part) => [part.key, part.tokens])).toEqual([
      ['input', 50],
      ['cacheRead', 800],
      ['cacheWrite', 150],
      ['output', 250],
    ]);
    expect(parts.reduce((sum, part) => sum + part.share, 0)).toBeCloseTo(100);
    expect(parts[1]).toMatchObject({ label: 'Cache read', value: '800', share: 64 });
  });

  it('is input and output alone for a provider that reports no cache', () => {
    const parts = tokenKinds({
      inputTokens: 300,
      outputTokens: 100,
      cacheReadInputTokens: null,
      cacheWriteInputTokens: null,
    });
    expect(parts.map((part) => part.key)).toEqual(['input', 'output']);
    expect(parts[0].share).toBe(75);
  });

  it('never shows an input below nothing when the cache counts exceed it', () => {
    const parts = tokenKinds({
      inputTokens: 100,
      outputTokens: 0,
      cacheReadInputTokens: 90,
      cacheWriteInputTokens: 40,
    });
    expect(parts.map((part) => part.key)).toEqual(['cacheRead', 'cacheWrite']);
  });

  it('is empty when nothing was read or written', () => {
    expect(
      tokenKinds({
        inputTokens: 0,
        outputTokens: 0,
        cacheReadInputTokens: null,
        cacheWriteInputTokens: null,
      })
    ).toEqual([]);
  });

  it('says the bar in words', () => {
    const parts = tokenKinds({
      inputTokens: 20_000,
      outputTokens: 5_000,
      cacheReadInputTokens: 15_000,
      cacheWriteInputTokens: 0,
    });
    expect(tokenKindsSummary(parts)).toBe(
      'Input 5.0k (20%), Cache read 15.0k (60%), Output 5.0k (20%)'
    );
  });
});
