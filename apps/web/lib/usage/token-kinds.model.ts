/**
 * The one bar a glance at token usage gets (components/token-kind-bar.tsx):
 * a total by how the provider counted it — input it read for the first
 * time, input it served from its cache, input it wrote to the cache, and
 * output. The four are what a provider's own dashboard shows, in its
 * words, so the two can be held side by side.
 *
 * The ledger's input is everything the model read, the cached tokens in
 * it; the input here is what is left when they are taken out. A kind with
 * nothing in it is left out. Tested in token-kinds.model.test.ts.
 */

import { formatTokens } from '@/lib/format-tokens';

export type TokenKindKey = 'input' | 'cacheRead' | 'cacheWrite' | 'output';

export interface TokenKindCounts {
  /** Everything the model read, cached or not. */
  inputTokens: number;
  outputTokens: number;
  /** Of `inputTokens`; null where the provider did not say. */
  cacheReadInputTokens: number | null;
  cacheWriteInputTokens: number | null;
}

export interface TokenKindPart {
  key: TokenKindKey;
  label: string;
  /** What the kind is, for whoever does not know the word. */
  hint: string;
  tokens: number;
  /** "12.4k" */
  value: string;
  /** 0–100: how much of the bar's width it takes. */
  share: number;
}

/** The four kinds, in the order the bar draws them. */
export const TOKEN_KINDS: { key: TokenKindKey; label: string; hint: string }[] = [
  {
    key: 'input',
    label: 'Input',
    hint: 'Read by the model for the first time, at the full price.',
  },
  {
    key: 'cacheRead',
    label: 'Cache read',
    hint: "Read again from the provider's cache, at a fraction of the price.",
  },
  {
    key: 'cacheWrite',
    label: 'Cache write',
    hint: "Read and kept in the provider's cache for the next request, at a little over the full price.",
  },
  { key: 'output', label: 'Output', hint: 'Written by the model.' },
];

function tokensOf(counts: TokenKindCounts, key: TokenKindKey): number {
  const read = Math.max(0, counts.cacheReadInputTokens ?? 0);
  const written = Math.max(0, counts.cacheWriteInputTokens ?? 0);
  switch (key) {
    case 'input':
      return Math.max(0, counts.inputTokens - read - written);
    case 'cacheRead':
      return read;
    case 'cacheWrite':
      return written;
    case 'output':
      return Math.max(0, counts.outputTokens);
  }
}

/**
 * The bar's parts, in a fixed order; the kinds with nothing in them left
 * out. They fill the bar unless `filled` (0–100) says how much of it they
 * take together: the context ring's bar is the model's whole window, and
 * what is left of it stays empty.
 */
export function tokenKinds(counts: TokenKindCounts, filled = 100): TokenKindPart[] {
  const parts = TOKEN_KINDS.map((kind) => ({ ...kind, tokens: tokensOf(counts, kind.key) }));
  const total = parts.reduce((sum, part) => sum + part.tokens, 0);
  return parts
    .filter((part) => part.tokens > 0)
    .map((part) => ({
      ...part,
      value: formatTokens(part.tokens),
      share: (part.tokens / total) * Math.min(100, Math.max(0, filled)),
    }));
}

/** The bar in a sentence, for a reader who cannot see it. */
export function tokenKindsSummary(parts: TokenKindPart[]): string {
  const total = parts.reduce((sum, part) => sum + part.tokens, 0);
  return parts
    .map((part) => `${part.label} ${part.value} (${Math.round((part.tokens / total) * 100)}%)`)
    .join(', ');
}

/** A surface's tokens, or a model's, as the bar takes them. */
export function surfaceKinds(tokens: {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}): TokenKindCounts {
  return {
    inputTokens: tokens.input,
    outputTokens: tokens.output,
    cacheReadInputTokens: tokens.cacheRead,
    cacheWriteInputTokens: tokens.cacheWrite,
  };
}

export function modelKinds(row: {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
}): TokenKindCounts {
  return {
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cacheReadInputTokens: row.cachedInputTokens,
    cacheWriteInputTokens: row.cacheWriteInputTokens,
  };
}
