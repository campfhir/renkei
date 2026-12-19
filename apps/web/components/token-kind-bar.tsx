/**
 * Tokens at a glance: one bar in four colours — input, cache read, cache
 * write, output — with the figures under it. My usage and Organization
 * Usage draw it over a period, the chat's model menu over the last
 * request, as wide as the model's window is full. What the parts are is lib/usage/token-kinds.model.ts.
 */

import {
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

export function TokenKindBar({
  counts,
  size = 'md',
  filled = 100,
}: {
  counts: TokenKindCounts;
  /** How much of the bar the parts take together (0–100); the rest stays empty. */
  filled?: number;
  /** `sm` fits the model menu: a thinner bar and smaller figures. */
  size?: 'sm' | 'md';
}) {
  const parts = tokenKinds(counts, filled);
  if (parts.length === 0) return null;
  return (
    <div data-testid="token-kind-bar">
      <div
        role="img"
        aria-label={tokenKindsSummary(parts)}
        className={`flex gap-px overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800 ${size === 'sm' ? 'h-1.5' : 'h-2.5'}`}
      >
        {parts.map((part) => (
          <div
            key={part.key}
            className={`h-full min-w-0.5 ${KIND_CLASS[part.key]}`}
            style={{ width: `${part.share}%` }}
          />
        ))}
      </div>
      <ul
        className={`mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-gray-500 dark:text-gray-400 ${size === 'sm' ? 'text-[11px]' : 'text-xs'}`}
      >
        {parts.map((part) => (
          <li
            key={part.key}
            data-kind={part.key}
            title={part.hint}
            className="inline-flex items-center gap-1.5"
          >
            <span className={`h-2 w-2 shrink-0 rounded-sm ${KIND_CLASS[part.key]}`} />
            {part.label}
            <span className="tabular-nums text-gray-700 dark:text-gray-300">{part.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
