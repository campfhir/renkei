import { modelKinds, surfaceKinds, tokenKinds, tokenKindsSummary } from './token-kinds.model';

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

  it('leaves the rest of the bar empty when the parts are only some of a whole', () => {
    const parts = tokenKinds(
      {
        inputTokens: 40_000,
        outputTokens: 2_000,
        cacheReadInputTokens: 30_000,
        cacheWriteInputTokens: null,
      },
      21
    );
    expect(parts.reduce((sum, part) => sum + part.share, 0)).toBeCloseTo(21);
    expect(parts.map((part) => [part.key, part.share])).toEqual([
      ['input', 5],
      ['cacheRead', 15],
      ['output', 1],
    ]);
    // In words it is still each part's share of what was counted.
    expect(tokenKindsSummary(parts)).toBe(
      'Input 10.0k (24%), Cache read 30.0k (71%), Output 2.0k (5%)'
    );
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

describe('a row of the bar', () => {
  it('for a surface is its input with the cached part named', () => {
    const parts = tokenKinds(
      surfaceKinds({ input: 100, output: 20, cacheRead: 60, cacheWrite: 10 })
    );
    expect(parts.map((part) => [part.key, part.tokens])).toEqual([
      ['input', 30],
      ['cacheRead', 60],
      ['cacheWrite', 10],
      ['output', 20],
    ]);
  });

  it('for a model is the same four', () => {
    const parts = tokenKinds(
      modelKinds({
        inputTokens: 100,
        outputTokens: 20,
        cachedInputTokens: 60,
        cacheWriteInputTokens: 10,
      })
    );
    expect(parts.map((part) => part.tokens)).toEqual([30, 60, 10, 20]);
  });
});
