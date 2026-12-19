/**
 * "Where tokens go" (components/token-breakdown-card.tsx) and the context
 * ring's list (the chat's model menu): the rows a breakdown is shown as,
 * their order and wording, each one's share, and the lines beside them.
 *
 * A breakdown is the ledger's tokens by what they were. The input rows are
 * what the model read; the output rows what it wrote. The platform's own
 * context is one row, its tool definitions counted in it and named beside
 * it. A bucket with nothing in it is left out. Tested in
 * token-breakdown.model.test.ts.
 */

import { formatTokens } from '@/lib/format-tokens';
import type { TokenBreakdownTotals } from './org-usage';

export type BreakdownRowKey =
  | 'platform'
  | 'instructions'
  | 'memory'
  | 'files'
  | 'summary'
  | 'userMessages'
  | 'toolResults'
  | 'replies'
  | 'response'
  | 'thinking'
  | 'toolCalls';

export interface BreakdownRow {
  key: BreakdownRowKey;
  label: string;
  /** What the row is, for whoever does not know the word. */
  hint: string;
  tokens: number;
  /** 0–100, of its own side (read or written). */
  share: number;
  /** A count inside the row: the platform row's tool definitions. */
  detail: string | null;
}

type Buckets = Pick<TokenBreakdownTotals, 'input' | 'output'>;

const INPUT_ROWS: { key: BreakdownRowKey; label: string; hint: string }[] = [
  {
    key: 'platform',
    label: 'Platform context',
    hint: 'What Renkei adds to every request and nobody typed: its own instructions to the model, the date and who is asking, and the tools on offer.',
  },
  {
    key: 'instructions',
    label: 'Instructions',
    hint: "A space's instructions, or a bot's instructions and guardrails.",
  },
  { key: 'memory', label: 'Memory', hint: 'Notes carried into every request.' },
  {
    key: 'files',
    label: 'Files',
    hint: 'Files kept in context or attached to a message, pictures included.',
  },
  {
    key: 'summary',
    label: 'Conversation summary',
    hint: 'The summary a long conversation was folded into.',
  },
  {
    key: 'userMessages',
    label: 'Messages',
    hint: 'What people typed, and what a bot was started with.',
  },
  { key: 'toolResults', label: 'Tool results', hint: 'What tools returned to the model.' },
  {
    key: 'replies',
    label: 'Earlier replies',
    hint: "The model's own earlier replies and tool calls, sent back as the conversation so far.",
  },
];

const OUTPUT_ROWS: { key: BreakdownRowKey; label: string; hint: string }[] = [
  { key: 'response', label: 'Response', hint: 'The reply the person reads.' },
  { key: 'thinking', label: 'Thinking', hint: 'What the model reasoned before answering.' },
  {
    key: 'toolCalls',
    label: 'Tool calls',
    hint: 'The calls the model wrote, with their arguments.',
  },
];

function percent(part: number, whole: number): number {
  return whole > 0 ? (part / whole) * 100 : 0;
}

function inputTokensOf(buckets: Buckets, key: BreakdownRowKey): number {
  switch (key) {
    case 'platform':
      return buckets.input.platform + buckets.input.toolDefinitions;
    case 'instructions':
    case 'memory':
    case 'files':
    case 'summary':
    case 'userMessages':
    case 'toolResults':
    case 'replies':
      return buckets.input[key];
    default:
      return 0;
  }
}

function outputTokensOf(buckets: Buckets, key: BreakdownRowKey): number {
  return key === 'response' || key === 'thinking' || key === 'toolCalls' ? buckets.output[key] : 0;
}

/** What the model read, largest share first; the rows with nothing in them left out. */
export function inputRows(buckets: Buckets): BreakdownRow[] {
  const total = INPUT_ROWS.reduce((sum, row) => sum + inputTokensOf(buckets, row.key), 0);
  return INPUT_ROWS.map((row) => {
    const tokens = inputTokensOf(buckets, row.key);
    return {
      ...row,
      tokens,
      share: percent(tokens, total),
      detail:
        row.key === 'platform' && buckets.input.toolDefinitions > 0
          ? `${formatTokens(buckets.input.toolDefinitions)} of it tool definitions`
          : null,
    };
  })
    .filter((row) => row.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens);
}

/** What the model wrote, in a fixed order; the rows with nothing in them left out. */
export function outputRows(buckets: Buckets): BreakdownRow[] {
  const total = OUTPUT_ROWS.reduce((sum, row) => sum + outputTokensOf(buckets, row.key), 0);
  return OUTPUT_ROWS.map((row) => {
    const tokens = outputTokensOf(buckets, row.key);
    return { ...row, tokens, share: percent(tokens, total), detail: null };
  }).filter((row) => row.tokens > 0);
}

export interface BreakdownView {
  read: BreakdownRow[];
  written: BreakdownRow[];
  /** "1.2M read · 80k written", over the calls that were broken down. */
  totals: string;
  /** Lines under the rows: the cache, compaction, what was not broken down. */
  notes: string[];
  /** Nothing in the window was broken down; `notes` may still say why. */
  empty: boolean;
}

/** The card: both sides, their totals, and the lines beside them. */
export function breakdownView(totals: TokenBreakdownTotals): BreakdownView {
  const read = inputRows(totals);
  const written = outputRows(totals);
  const readTotal = read.reduce((sum, row) => sum + row.tokens, 0);
  const writtenTotal = written.reduce((sum, row) => sum + row.tokens, 0);
  const notes: string[] = [];
  if (totals.cacheReadInputTokens > 0 || totals.cacheWriteInputTokens > 0) {
    const share = Math.round(percent(totals.cacheReadInputTokens, totals.inputTokens));
    notes.push(
      `Cache: ${formatTokens(totals.cacheReadInputTokens)} of what was read came from the provider's cache (${share}%)` +
        (totals.cacheWriteInputTokens > 0
          ? `, and ${formatTokens(totals.cacheWriteInputTokens)} was written to it.`
          : '.')
    );
  }
  const compaction = totals.compactionInputTokens + totals.compactionOutputTokens;
  if (compaction > 0) {
    notes.push(
      `Compaction: ${formatTokens(compaction)} tokens went on folding long conversations into summaries, on top of the rows above.`
    );
  }
  const unattributed = totals.unattributedInputTokens + totals.unattributedOutputTokens;
  if (unattributed > 0) {
    notes.push(
      `${formatTokens(unattributed)} tokens are not broken down: calls from before this was recorded, and small one-off calls such as titles.`
    );
  }
  return {
    read,
    written,
    totals: `${formatTokens(readTotal)} read · ${formatTokens(writtenTotal)} written`,
    notes,
    empty: read.length === 0 && written.length === 0,
  };
}

/** What the last request to the model carried, for the context ring's list. */
export interface ContextBreakdown {
  input: TokenBreakdownTotals['input'];
  /** How much of it the provider served from its cache; null when it did not say. */
  cacheReadInputTokens: number | null;
}

export interface ContextLine {
  key: BreakdownRowKey;
  label: string;
  /** "12.4k" */
  value: string;
  /** 0–100, of what the request carried. */
  share: number;
  detail: string | null;
}

/** The ring's list: what the last request carried, largest first, and the cached share. */
export function contextLines(context: ContextBreakdown | null): {
  lines: ContextLine[];
  cached: string | null;
} {
  if (context === null) return { lines: [], cached: null };
  const rows = inputRows({
    input: context.input,
    output: { response: 0, thinking: 0, toolCalls: 0 },
  });
  const total = rows.reduce((sum, row) => sum + row.tokens, 0);
  return {
    lines: rows.map((row) => ({
      key: row.key,
      label: row.label,
      value: formatTokens(row.tokens),
      share: row.share,
      detail: row.detail,
    })),
    cached:
      context.cacheReadInputTokens !== null && total > 0
        ? `${formatTokens(context.cacheReadInputTokens)} of it read from cache (${Math.round(percent(context.cacheReadInputTokens, total))}%)`
        : null,
  };
}
