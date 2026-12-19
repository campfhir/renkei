/**
 * "Where tokens go": the window's tokens by what they were — the
 * platform's own context, instructions, memory, files, messages, tool
 * results and earlier replies on the way in; response, thinking and tool
 * calls on the way out — the same card org-wide (Organization Usage) and
 * for one person (My usage). What it shows and says is
 * lib/usage/token-breakdown.model.ts.
 */

import { formatTokens } from '@/lib/format-tokens';
import type { TokenBreakdownTotals } from '@/lib/usage/org-usage';
import { breakdownView, type BreakdownRow } from '@/lib/usage/token-breakdown.model';

function Rows({
  heading,
  rows,
  className,
}: {
  heading: string;
  rows: BreakdownRow[];
  className: string;
}) {
  if (rows.length === 0) return null;
  return (
    <div>
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {heading}
      </h3>
      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.key} data-bucket={row.key}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="min-w-0 truncate" title={row.hint}>
                {row.label}
              </span>
              <span className="shrink-0 tabular-nums text-gray-600 dark:text-gray-400">
                {formatTokens(row.tokens)}
                <span className="ml-1 text-xs text-gray-400">({Math.round(row.share)}%)</span>
              </span>
            </div>
            {row.detail ? (
              <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{row.detail}</p>
            ) : null}
            <div
              className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800"
              aria-hidden="true"
            >
              <div
                className={`h-full rounded-full ${className}`}
                style={{ width: `${row.share}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TokenBreakdownCard({ breakdown }: { breakdown: TokenBreakdownTotals }) {
  const view = breakdownView(breakdown);
  return (
    <section
      aria-labelledby="token-breakdown-heading"
      className="rounded-lg border border-gray-200 p-4 dark:border-gray-800"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="token-breakdown-heading" className="text-sm font-semibold">
          Where tokens go
        </h2>
        {!view.empty && (
          <span className="text-xs tabular-nums text-gray-500 dark:text-gray-400">
            {view.totals}
          </span>
        )}
      </div>
      {view.empty ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">
          No model call in this period has been broken down yet.
        </p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Rows heading="What the model read" rows={view.read} className="bg-blue-500" />
          <Rows heading="What the model wrote" rows={view.written} className="bg-purple-500" />
        </div>
      )}
      {view.notes.length > 0 && (
        <ul className="mt-4 space-y-1 text-xs text-gray-500 dark:text-gray-400">
          {view.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {!view.empty && (
        <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">
          The split is an estimate from the size of each part of a request, scaled to the
          provider&rsquo;s own totals.
        </p>
      )}
    </section>
  );
}
