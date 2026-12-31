/**
 * "Where tokens go" (components/token-breakdown-card.tsx) and the context
 * ring's list (the chat's model menu): the rows a breakdown is shown as,
 * their order and wording, and each one's share.
 *
 * A breakdown is the ledger's tokens by what they were; how the provider
 * counted them (cached or not) is the bar over it, token-kinds.model.ts. The input rows are
 * what the model read; the output rows what it wrote. The platform's own
 * context is one row, its tool definitions counted in it and named beside
 * it. A call that was not broken down is counted whole, its tokens read and
 * its tokens written, in a row for what it was for (compaction, briefings,
 * projects, CI) or else as Other, so the rows add up to the bar over them. A bucket with nothing
 * in it is left out. Tested in
 * token-breakdown.model.test.ts.
 */

import { formatTokens } from '@/lib/format-tokens';
import type { TokenBreakdownTotals } from './org-usage';
import type { TokenKindCounts } from './token-kinds.model';

/** The rows of calls counted whole: no request of theirs was split into parts. */
export type WholeRowKey =
  | 'compaction'
  | 'briefings'
  | 'suggestions'
  | 'context'
  | 'projects'
  | 'ci'
  | 'botMaintenance'
  | 'teamContext'
  | 'knowledge'
  | 'other';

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
  | 'toolCalls'
  | WholeRowKey;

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

/** The ledger's purposes under each row; a purpose no row names is Other's. */
const WHOLE_ROWS: { key: WholeRowKey; label: string; hint: string; purposes: string[] }[] = [
  {
    key: 'compaction',
    label: 'Compaction',
    hint: 'Calls that folded a long conversation into its summary.',
    purposes: ['compaction'],
  },
  {
    key: 'briefings',
    label: 'Briefings',
    hint: "Writing Home's briefing, and preparing it to be read aloud.",
    purposes: ['briefing'],
  },
  {
    key: 'suggestions',
    label: 'Suggestions',
    hint: 'Writing the prompts a chat suggests over its message box.',
    purposes: ['suggestions'],
  },
  {
    key: 'context',
    label: 'Context',
    hint: 'Asking you about yourself, and shortening what you said for your chats to carry.',
    purposes: ['user_context'],
  },
  {
    key: 'projects',
    label: 'Projects',
    hint: 'Choosing a bot for a deliverable, drafting updates and describing files.',
    purposes: ['project_lead', 'project_update', 'project_file_details'],
  },
  {
    key: 'ci',
    label: 'CI assistance',
    hint: "The pipeline builder's assistant, and building blocks drafted from a description.",
    purposes: ['pipeline_assistant', 'ci_block_draft'],
  },
  {
    key: 'botMaintenance',
    label: 'Bot maintenance',
    hint: "Drafting bots, writing their descriptions and folding their memory. The organization's, not a person's.",
    purposes: ['agent_description', 'agent_draft', 'agent_memory'],
  },
  {
    key: 'teamContext',
    label: 'Team context',
    hint: "Summarizing each person's teams for their chats and bots to carry. The organization's, not a person's.",
    purposes: ['team_context'],
  },
  {
    key: 'knowledge',
    label: 'Knowledge indexing',
    hint: "Finding a document's keywords as it is indexed. The organization's, not a person's.",
    purposes: ['knowledge_keywords'],
  },
  {
    key: 'other',
    label: 'Other',
    hint: 'Calls with no row of their own: naming a chat, digesting a file, refining a prompt, bot reviews and the like, and anything from before the split was kept.',
    purposes: [],
  },
];

/** Tokens of the calls counted whole, for one side, by row. */
type WholeCalls = Partial<Record<WholeRowKey, number>>;

function wholeRowOf(purpose: string): WholeRowKey {
  return WHOLE_ROWS.find((row) => row.purposes.includes(purpose))?.key ?? 'other';
}

function wholeCalls(
  totals: TokenBreakdownTotals,
  side: 'inputTokens' | 'outputTokens'
): WholeCalls {
  const byRow: WholeCalls = {};
  for (const calls of totals.unsplit) {
    const key = wholeRowOf(calls.purpose);
    byRow[key] = (byRow[key] ?? 0) + calls[side];
  }
  return byRow;
}

function wholeRows(whole: WholeCalls): Omit<BreakdownRow, 'share'>[] {
  return WHOLE_ROWS.map(({ key, label, hint }) => ({
    key,
    label,
    hint,
    tokens: whole[key] ?? 0,
    detail: null,
  }));
}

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

/** Each row with its share of the side; the rows with nothing in them left out. */
function withShares(rows: Omit<BreakdownRow, 'share'>[]): BreakdownRow[] {
  const total = rows.reduce((sum, row) => sum + row.tokens, 0);
  return rows
    .filter((row) => row.tokens > 0)
    .map((row) => ({ ...row, share: percent(row.tokens, total) }));
}

/** What the model read, largest share first and Other last; the rows with nothing in them left out. */
export function inputRows(buckets: Buckets, whole: WholeCalls = {}): BreakdownRow[] {
  const rows = INPUT_ROWS.map((row) => ({
    ...row,
    tokens: inputTokensOf(buckets, row.key),
    detail:
      row.key === 'platform' && buckets.input.toolDefinitions > 0
        ? `${formatTokens(buckets.input.toolDefinitions)} of it tool definitions`
        : null,
  }));
  const last = (row: { key: BreakdownRowKey }) => (row.key === 'other' ? 1 : 0);
  return withShares(
    [...rows, ...wholeRows(whole)].sort((a, b) => last(a) - last(b) || b.tokens - a.tokens)
  );
}

/** What the model wrote, in a fixed order; the rows with nothing in them left out. */
export function outputRows(buckets: Buckets, whole: WholeCalls = {}): BreakdownRow[] {
  return withShares([
    ...OUTPUT_ROWS.map((row) => ({
      ...row,
      tokens: outputTokensOf(buckets, row.key),
      detail: null,
    })),
    ...wholeRows(whole),
  ]);
}

export interface BreakdownView {
  read: BreakdownRow[];
  written: BreakdownRow[];
  /** "1.2M read · 80k written", over every call in the window. */
  totals: string;
}

/** The card: both sides and their totals. */
export function breakdownView(totals: TokenBreakdownTotals): BreakdownView {
  const read = inputRows(totals, wholeCalls(totals, 'inputTokens'));
  const written = outputRows(totals, wholeCalls(totals, 'outputTokens'));
  const sum = (rows: BreakdownRow[]) => rows.reduce((total, row) => total + row.tokens, 0);
  return {
    read,
    written,
    totals: `${formatTokens(sum(read))} read · ${formatTokens(sum(written))} written`,
  };
}

/** What the last request to the model carried, for the context ring's bar and list. */
export interface ContextBreakdown {
  input: TokenBreakdownTotals['input'];
  /** What the reply to it came to. */
  outputTokens: number;
  /** How much of it the provider served from its cache, and wrote to it; null when it did not say. */
  cacheReadInputTokens: number | null;
  cacheWriteInputTokens: number | null;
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

/** The ring's bar: the last request and its reply as the provider counted them. */
export function contextKinds(context: ContextBreakdown): TokenKindCounts {
  const inputTokens = Object.values(context.input).reduce((sum, tokens) => sum + tokens, 0);
  return {
    inputTokens,
    outputTokens: context.outputTokens,
    cacheReadInputTokens: context.cacheReadInputTokens,
    cacheWriteInputTokens: context.cacheWriteInputTokens,
  };
}

/** The ring's list, opened from the bar: what the last request carried, largest first. */
export function contextLines(context: ContextBreakdown | null): ContextLine[] {
  if (context === null) return [];
  return inputRows({
    input: context.input,
    output: { response: 0, thinking: 0, toolCalls: 0 },
  }).map((row) => ({
    key: row.key,
    label: row.label,
    value: formatTokens(row.tokens),
    share: row.share,
    detail: row.detail,
  }));
}
