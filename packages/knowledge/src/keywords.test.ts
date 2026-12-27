/**
 * Keyword enrichment: the prompt is bounded, the reply parser is tolerant
 * of the ways a model disobeys "strict JSON", and resolution is enrichment
 * only — every way of being unconfigured yields null, never an error.
 */

jest.mock('@renkei/settings', () => ({ getOrgSettings: jest.fn() }));
jest.mock('@renkei/agent-llm', () => ({ resolveAgentLlm: jest.fn() }));

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { LlmProvider, LlmRequest } from '@renkei/agent-llm';
import {
  parseKeywords,
  normalizeKeywords,
  keywordPrompt,
  createLlmKeywordExtractor,
  resolveKeywordExtractor,
  KEYWORD_INPUT_MAX_CHARS,
  MAX_KEYWORDS,
} from './keywords';

const { getOrgSettings: mockOrgSettings } = jest.requireMock<{ getOrgSettings: jest.Mock }>(
  '@renkei/settings'
);
const { resolveAgentLlm: mockResolveLlm } = jest.requireMock<{ resolveAgentLlm: jest.Mock }>(
  '@renkei/agent-llm'
);

describe('parseKeywords', () => {
  it('reads a JSON array', () => {
    expect(parseKeywords('["ENG-787", "printer outage", "Sam Okafor"]')).toEqual([
      'ENG-787',
      'printer outage',
      'Sam Okafor',
    ]);
  });

  it('finds the array inside fences or a preamble', () => {
    expect(parseKeywords('Here you go:\n```json\n["a", "b"]\n```')).toEqual(['a', 'b']);
  });

  it('falls back to one-per-line, stripping bullets and quotes', () => {
    expect(parseKeywords('- "vendor contract"\n2. renewal\n* Acme')).toEqual([
      'vendor contract',
      'renewal',
      'Acme',
    ]);
  });

  it('falls back to a comma list on a single line', () => {
    expect(parseKeywords('alpha, beta, gamma')).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('dedupes case-insensitively, drops sentences and non-strings, caps the count', () => {
    const many = JSON.stringify([
      'Acme',
      'acme',
      42,
      'x'.repeat(61),
      '',
      ...Array.from({ length: 30 }, (_, i) => `term ${i}`),
    ]);
    const parsed = parseKeywords(many);
    expect(parsed[0]).toBe('Acme');
    expect(parsed).not.toContain('acme');
    expect(parsed.every((keyword) => keyword.length <= 60)).toBe(true);
    expect(parsed).toHaveLength(MAX_KEYWORDS);
  });

  it('yields nothing for a reply with no list in it', () => {
    expect(parseKeywords('')).toEqual([]);
    expect(parseKeywords('   ')).toEqual([]);
  });
});

describe('normalizeKeywords', () => {
  it('cleans a supplied list the same way as a parsed reply', () => {
    expect(normalizeKeywords(['- Acme ', '"acme"', 'x'.repeat(61), '', 7, 'ENG-787'])).toEqual([
      'Acme',
      'ENG-787',
    ]);
  });
});

describe('keywordPrompt', () => {
  it('caps the document it shows the model', () => {
    const prompt = keywordPrompt('T', 'x'.repeat(KEYWORD_INPUT_MAX_CHARS * 2));
    expect(prompt.length).toBeLessThan(KEYWORD_INPUT_MAX_CHARS + 1_000);
    expect(prompt).toContain('[…truncated]');
    expect(prompt).toContain('Title: T');
  });
});

describe('createLlmKeywordExtractor', () => {
  function providerAnswering(text: string, requests: LlmRequest[]): LlmProvider {
    return {
      complete: async (request) => {
        requests.push(request);
        return ok({
          content: [{ type: 'text' as const, text }],
          stopReason: 'end_turn' as const,
          usage: { inputTokens: 1, outputTokens: 1 },
        });
      },
    };
  }

  it('asks once, at temperature 0, with no tools, and parses the reply', async () => {
    const requests: LlmRequest[] = [];
    const extractor = createLlmKeywordExtractor(providerAnswering('["a","b"]', requests));
    const result = await extractor.extract({ title: 'Doc', content: 'body' });
    expect(result).toEqual(ok(['a', 'b']));
    expect(requests).toHaveLength(1);
    expect(requests[0]?.temperature).toBe(0);
    expect(requests[0]?.tools).toEqual([]);
    expect(requests[0]?.timeoutMs).toBeDefined();
  });

  it('skips the call for blank content', async () => {
    const requests: LlmRequest[] = [];
    const extractor = createLlmKeywordExtractor(providerAnswering('["a"]', requests));
    expect(await extractor.extract({ title: 'Doc', content: '  ' })).toEqual(ok([]));
    expect(requests).toHaveLength(0);
  });

  it('skips the call for content under the minimum size, and sends content at it', async () => {
    const requests: LlmRequest[] = [];
    const extractor = createLlmKeywordExtractor(providerAnswering('["a"]', requests), {
      minChars: 10,
    });
    expect(await extractor.extract({ title: '', content: ' short  ' })).toEqual(ok([]));
    expect(requests).toHaveLength(0);
    expect(await extractor.extract({ title: '', content: 'x'.repeat(10) })).toEqual(ok(['a']));
    expect(requests).toHaveLength(1);
  });

  it('tells what an answered call used, and nothing of one it did not make', async () => {
    const onCall = jest.fn(async () => {});
    const extractor = createLlmKeywordExtractor(providerAnswering('["a"]', []), { onCall });
    await extractor.extract({ title: '', content: ' ' });
    expect(onCall).not.toHaveBeenCalled();
    await extractor.extract({ title: '', content: 'body' });
    expect(onCall).toHaveBeenCalledWith({ inputTokens: 1, outputTokens: 1 }, expect.any(Number));
  });

  it('reports a provider failure as KEYWORDS_FAILED', async () => {
    const extractor = createLlmKeywordExtractor({
      complete: async () => err('timeout' as const),
    });
    const result = await extractor.extract({ title: '', content: 'body' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.err.type).toBe('KEYWORDS_FAILED');
  });
});

describe('resolveKeywordExtractor', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOrgSettings.mockResolvedValue(
      ok({ knowledgeKeywordEnrichment: true, knowledgeKeywordMinChars: 500 })
    );
    mockResolveLlm.mockResolvedValue(ok({ provider: { complete: jest.fn() } }));
  });

  it('resolves the org default model when the org setting is on', async () => {
    expect(await resolveKeywordExtractor()).not.toBeNull();
    expect(mockResolveLlm).toHaveBeenCalledWith(null);
  });

  it('carries the org minimum size into the extractor', async () => {
    const complete = jest.fn();
    mockResolveLlm.mockResolvedValue(ok({ provider: { complete } }));
    const extractor = await resolveKeywordExtractor();
    expect(await extractor?.extract({ title: '', content: 'x'.repeat(499) })).toEqual(ok([]));
    expect(complete).not.toHaveBeenCalled();
  });

  it('is null when the org setting is off — the default — and never asks for a model', async () => {
    mockOrgSettings.mockResolvedValue(
      ok({ knowledgeKeywordEnrichment: false, knowledgeKeywordMinChars: 500 })
    );
    expect(await resolveKeywordExtractor()).toBeNull();
    expect(mockResolveLlm).not.toHaveBeenCalled();
  });

  it('is null when settings cannot be read', async () => {
    mockOrgSettings.mockResolvedValue(err('DB_ERROR' as const));
    expect(await resolveKeywordExtractor()).toBeNull();
  });

  it('is null when the org has no default model — never an error', async () => {
    mockResolveLlm.mockResolvedValue(err('NO_MODEL' as const));
    expect(await resolveKeywordExtractor()).toBeNull();
  });
});
