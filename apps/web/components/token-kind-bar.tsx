/**
 * Tokens at a glance: one bar in four colours — input, cache read, cache
 * write, output — with the figures under it. My usage and Organization
 * Usage draw it over a period, and a row of it for each surface and each
 * model; the chat's model menu draws the last request, as wide as the
 * model's window is full. What the parts are is
 * lib/usage/token-kinds.model.ts.
 */

import {
  TOKEN_KINDS,
  tokenKinds,
  tokenKindsSummary,
  type TokenKindCounts,
  type TokenKindKey,
} from '@/lib/usage/token-kinds.model';

// One colour per kind wherever the bar is drawn. The cached read is the
// pale one: it is most of the bar and the least of the bill.
const KIND_CLASS: Record<TokenKindKey, string> = {
  input: 'bg-blue-600',
  cacheRead: 'bg-sky-300 dark:bg-sky-400',
  cacheWrite: 'bg-amber-500',
  output: 'bg-purple-500',
};

const TRACK_HEIGHT = { xs: 'h-1', sm: 'h-1.5', md: 'h-2.5' };

/** The bar alone. `filled` (0–100) is how much of it the parts take; the rest stays empty. */
export function TokenKindTrack({
  counts,
  filled = 100,
  size = 'md',
}: {
  counts: TokenKindCounts;
  filled?: number;
  size?: keyof typeof TRACK_HEIGHT;
}) {
  const parts = tokenKinds(counts, filled);
  return (
    <div
      role="img"
      aria-label={parts.length > 0 ? tokenKindsSummary(parts) : 'No tokens'}
      className={`flex gap-px overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800 ${TRACK_HEIGHT[size]}`}
    >
      {parts.map((part) => (
        <div
          key={part.key}
          className={`h-full min-w-0.5 ${KIND_CLASS[part.key]}`}
          style={{ width: `${part.share}%` }}
        />
      ))}
    </div>
  );
}

/** What the colours are: with `counts`, the kinds it holds and their figures; without, all four by name. */
export function TokenKindLegend({
  counts,
  size = 'md',
}: {
  counts?: TokenKindCounts;
  size?: 'sm' | 'md';
}) {
  const entries = counts
    ? tokenKinds(counts)
    : TOKEN_KINDS.map((kind) => ({ ...kind, value: null }));
  return (
    <ul
      className={`flex flex-wrap gap-x-3 gap-y-0.5 text-gray-500 dark:text-gray-400 ${size === 'sm' ? 'text-[11px]' : 'text-xs'}`}
    >
      {entries.map((entry) => (
        <li
          key={entry.key}
          data-kind={entry.key}
          title={entry.hint}
          className="inline-flex items-center gap-1.5"
        >
          <span className={`h-2 w-2 shrink-0 rounded-sm ${KIND_CLASS[entry.key]}`} />
          {entry.label}
          {entry.value !== null && (
            <span className="tabular-nums text-gray-700 dark:text-gray-300">{entry.value}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The bar with its figures under it. */
export function TokenKindBar({
  counts,
  filled = 100,
  size = 'md',
}: {
  counts: TokenKindCounts;
  filled?: number;
  size?: 'sm' | 'md';
}) {
  if (tokenKinds(counts).length === 0) return null;
  return (
    <div data-testid="token-kind-bar" className="space-y-1.5">
      <TokenKindTrack counts={counts} filled={filled} size={size} />
      <TokenKindLegend counts={counts} size={size} />
    </div>
  );
}
