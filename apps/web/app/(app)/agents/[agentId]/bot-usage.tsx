'use client';

/**
 * A bot's Usage tab: My usage (utilization/utilization-viewer.tsx), for
 * this bot alone. The same periods, the same four figures, the same
 * squares for the days it worked, then who used it, the models it thought
 * with and the tools it used most.
 *
 * The page draws the default period on the server; a period pressed here
 * asks `getBotUsageReport` again in the browser's own time zone. Whose
 * asks a viewer is shown, and every word in "Who used it", is
 * bot-usage.model.ts.
 */

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { cardClass } from '@renkei/ui';
import { ActivityCalendar } from '@/components/activity-calendar';
import { Leaderboard } from '@/components/leaderboard';
import { LoadingLine } from '@/components/skeleton';
import { modelLabel } from '@/lib/agents/model-label';
import { friendlyToolName } from '@/lib/tool-name';
import { signInUrl } from '@/lib/sign-in-url';
import { clientLogger } from '@/lib/client-logger';
import type { ModelTokenRow, OrgToolRow } from '@/lib/usage/org-usage';
import { activeSummary } from '../../admin/usage/window';
import { UTILIZATION_PERIODS, formatTokens, tokensPerRun } from '../../utilization/window';
import { getBotUsageReport, type BotUsageReport } from './bot-usage-actions';
import { failedHint } from './bot-usage.model';

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-gray-200 px-4 py-3 dark:border-gray-800">
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

export default function BotUsage({
  agentId,
  initial,
}: {
  agentId: string;
  initial: BotUsageReport;
}): React.ReactNode {
  const [report, setReport] = useState(initial);
  const [pending, startTransition] = useTransition();

  function refresh(periodKey: string) {
    startTransition(async () => {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const next = await getBotUsageReport(agentId, periodKey, timeZone);
      if (next.signedOut) {
        window.location.href = signInUrl(`/agents/${agentId}?tab=usage`);
        return;
      }
      if (next.error)
        clientLogger.warn('bot-usage', 'bot usage report failed', next.error, { periodKey });
      setReport(next);
    });
  }

  const { totals } = report;
  const perTask = tokensPerRun(totals.inputTokens, totals.outputTokens, totals.runs);
  const hourly = report.days <= 1;
  const active = activeSummary(report.cells);
  const modelTotal = report.byModel.reduce(
    (sum, row) => sum + row.inputTokens + row.outputTokens,
    0
  );

  return (
    <div className="flex flex-col gap-4">
      {report.error && (
        <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200">
          {report.error}
        </p>
      )}

      <nav className="flex flex-wrap items-center gap-2" aria-label="Period">
        {UTILIZATION_PERIODS.map((period) => (
          <button
            key={period.key}
            type="button"
            disabled={pending}
            onClick={() => refresh(period.key)}
            aria-pressed={report.periodKey === period.key}
            className={`rounded-lg border px-3 py-1.5 text-sm disabled:opacity-50 ${
              report.periodKey === period.key
                ? 'border-blue-600 bg-blue-50 font-medium text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
                : 'border-gray-300 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-900'
            }`}
          >
            {period.label}
          </button>
        ))}
        {pending && <LoadingLine />}
        <Link
          href={`/agents/${agentId}/runs`}
          className="ml-auto text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          See every task
        </Link>
      </nav>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Totals">
        <Stat
          label="Tokens"
          value={formatTokens(totals.inputTokens + totals.outputTokens)}
          hint={`${formatTokens(totals.inputTokens)} in · ${formatTokens(totals.outputTokens)} out`}
        />
        <Stat
          label="Tasks"
          value={totals.runs.toLocaleString('en-US')}
          hint={failedHint(totals.failures, totals.runs)}
        />
        <Stat
          label="Tool calls"
          value={totals.toolCalls.toLocaleString('en-US')}
          hint={failedHint(totals.toolErrors, totals.toolCalls)}
        />
        <Stat
          label="Tokens per task"
          value={perTask > 0 ? formatTokens(perTask) : '—'}
          hint="Average across every task in the period"
        />
      </section>

      <figure className="rounded-lg border border-gray-200 p-4 dark:border-gray-800">
        <figcaption className="mb-3 flex flex-wrap items-baseline gap-x-3 text-sm font-medium text-gray-700 dark:text-gray-300">
          {hourly ? 'Active hours' : 'Active days'}
          <span className="font-normal tabular-nums text-gray-500">
            {active.active.toLocaleString('en-US')} / {active.total.toLocaleString('en-US')}
          </span>
        </figcaption>
        <ActivityCalendar cells={report.cells} hourly={hourly} />
      </figure>

      <section aria-labelledby="bot-used-by" className={cardClass()}>
        <h2 id="bot-used-by" className="text-sm font-semibold">
          Who used it
        </h2>
        <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">
          {report.othersLine ?? 'The tasks you asked it for. Its owner sees everyone who asked.'}
        </p>
        {report.usedBy.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Nobody gave it a task in this period.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="py-1.5 pr-3 font-medium">Who</th>
                  <th className="py-1.5 pr-3 font-medium">How</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Tasks</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Tokens</th>
                  <th className="py-1.5 text-right font-medium">Last</th>
                </tr>
              </thead>
              <tbody>
                {report.usedBy.map((row) => (
                  <tr key={row.key} className="border-t border-gray-200 dark:border-gray-800">
                    <td className="py-2 pr-3 font-medium">{row.who}</td>
                    <td className="py-2 pr-3 text-gray-600 dark:text-gray-400">{row.how}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {row.tasks.toLocaleString('en-US')}
                      {row.failures > 0 ? (
                        <span className="ml-1.5 text-xs text-red-600 dark:text-red-400">
                          {row.failures.toLocaleString('en-US')} failed
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatTokens(row.tokens)}
                    </td>
                    <td className="py-2 text-right text-xs whitespace-nowrap text-gray-600 dark:text-gray-400">
                      {new Date(row.lastAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Leaderboard<ModelTokenRow>
          heading="Tokens by model"
          hint="Every model call it made in the period."
          rows={report.byModel}
          empty="It called no model in this period."
          keyOf={(row) => `${row.provider ?? ''}:${row.model ?? ''}`}
          labelOf={(row) => modelLabel(row.provider, row.model)}
          valueOf={(row) => row.inputTokens + row.outputTokens}
          formatValue={(row) => {
            const total = row.inputTokens + row.outputTokens;
            const share = modelTotal > 0 ? Math.round((total / modelTotal) * 100) : 0;
            return `${formatTokens(total)} · ${share}% · ${row.calls.toLocaleString('en-US')} calls`;
          }}
          barClassName="bg-indigo-500"
        />
        <Leaderboard<OrgToolRow>
          heading="Tools it used most"
          hint="Its most-called tools in the period."
          rows={report.topTools}
          empty="It called no tool in this period."
          keyOf={(row) => row.tool}
          labelOf={(row) => friendlyToolName(row.tool, null)}
          valueOf={(row) => row.calls}
          formatValue={(row) =>
            row.errors > 0
              ? `${row.calls.toLocaleString('en-US')} (${row.errors.toLocaleString('en-US')} failed)`
              : row.calls.toLocaleString('en-US')
          }
        />
      </div>

      <p className="text-xs text-gray-500 dark:text-gray-400">
        Days are calendar days in {report.timeZone}. Counts only, never what a task said.
      </p>
    </div>
  );
}
