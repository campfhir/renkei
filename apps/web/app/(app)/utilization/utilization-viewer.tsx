'use client';

/**
 * My usage: how much I am using, whether it is working, and what it costs.
 *
 * Three questions, in that order. The headline tiles answer the first at a
 * glance; the chart shows the shape over time for whichever series is
 * chosen (tokens, runs, tool calls — one chart, one toggle, so they share
 * an axis of time rather than each getting a strip of its own); the
 * attention list and the per-agent table answer the second and third,
 * each row linking to the agent's own page where the optimizer lives.
 */

import { useState, useTransition } from 'react';
import Link from 'next/link';
import TokenLimitsCard from '@/components/token-limits-card';
import { signInUrl } from '@/lib/sign-in-url';
import { getUtilizationReport, type UtilizationReport } from './actions';
import {
  UTILIZATION_PERIODS,
  failingMost,
  failureKindLabel,
  formatTokens,
  periodCaption,
  tokensPerRun,
} from './window';
import { activeSummary } from '../admin/usage/window';
import { TokenBreakdownCard } from '@/components/token-breakdown-card';
import { TokenKindLegend, TokenKindTrack } from '@/components/token-kind-bar';
import { TokenSurfaceBreakdown } from '@/components/token-surface-breakdown';
import { modelKinds } from '@/lib/usage/token-kinds.model';
import { VoiceUsageCard } from '@/components/voice-usage-card';
import { ImageUsageCard } from '@/components/image-usage-card';
import { DocumentUsageCard } from '@/components/document-usage-card';
import { Leaderboard } from '@/components/leaderboard';
import type {
  EfficientAgentRow,
  ModelTokenRow,
  OrgToolRow,
  TopAgentRow,
} from '@/lib/usage/org-usage';
import { modelLabel } from '@/lib/agents/model-label';
import { UsageChart, USAGE_SERIES, type UsageSeries } from '@/components/usage-chart';
import { ActivityCalendar } from '@/components/activity-calendar';
import type { AgentUtilizationRow } from '@/lib/usage/user-utilization';
import { LoadingLine } from '@/components/skeleton';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { clientLogger } from '@/lib/client-logger';

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-gray-200 px-4 py-3 dark:border-gray-800">
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

/** The "By agent" table's rows — shared between the on and off groups. */
function AgentTable({ agents }: { agents: AgentUtilizationRow[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-800">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500 dark:bg-gray-900">
          <tr>
            <th className="px-3 py-2 font-medium">Bot</th>
            <th className="px-3 py-2 text-right font-medium">Tasks</th>
            <th className="px-3 py-2 text-right font-medium">Failed</th>
            <th className="px-3 py-2 text-right font-medium">Tokens</th>
            <th className="px-3 py-2 text-right font-medium">Per task</th>
            <th className="px-3 py-2 font-medium">Last failure</th>
            <th className="px-3 py-2 font-medium" aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {agents.map((agent) => {
            const tokens = agent.inputTokens + agent.outputTokens;
            return (
              <tr key={agent.agentId} className="border-t border-gray-200 dark:border-gray-800">
                <td className="px-3 py-2">
                  <Link
                    href={`/agents/${agent.agentId}`}
                    className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    {agent.name}
                  </Link>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {agent.runs.toLocaleString('en-US')}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {agent.failures > 0 ? (
                    <span className="text-red-600 dark:text-red-400">{agent.failures}</span>
                  ) : (
                    '—'
                  )}
                </td>
                <td
                  className="px-3 py-2 text-right tabular-nums"
                  title={`${agent.inputTokens.toLocaleString('en-US')} in, ${agent.outputTokens.toLocaleString('en-US')} out`}
                >
                  {formatTokens(tokens)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {agent.runs > 0
                    ? formatTokens(tokensPerRun(agent.inputTokens, agent.outputTokens, agent.runs))
                    : '—'}
                </td>
                <td className="max-w-xs truncate px-3 py-2 text-xs text-gray-600 dark:text-gray-400">
                  {agent.lastFailureAt ? (
                    <>
                      {agent.lastFailureStep ? `at “${agent.lastFailureStep}”, ` : ''}
                      {failureKindLabel(agent.lastFailureKind)} ·{' '}
                      {new Date(agent.lastFailureAt).toLocaleDateString()}
                    </>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="px-3 py-2 text-right">
                  <Link
                    href={`/agents/${agent.agentId}#improve`}
                    className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Improve
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function UtilizationViewer({ initial }: { initial: UtilizationReport }) {
  const [report, setReport] = useState(initial);
  const periodAnchor = useCoachAnchor('utilization-period');
  const statsAnchor = useCoachAnchor('utilization-stats');
  const [series, setSeries] = useState<UsageSeries>('tokens');
  const [showDisabled, setShowDisabled] = useState(false);
  const [pending, startTransition] = useTransition();

  function refresh(periodKey: string) {
    startTransition(async () => {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const next = await getUtilizationReport(periodKey, timeZone);
      if (next.signedOut) {
        window.location.href = signInUrl(`/utilization`);
        return;
      }
      if (next.error)
        clientLogger.warn('utilization', 'utilization report failed', next.error, { periodKey });
      setReport(next);
    });
  }

  const { totals } = report;
  const totalTokens = totals.inputTokens + totals.outputTokens;
  const chatTokens = totals.chatInputTokens + totals.chatOutputTokens;
  const perRun = tokensPerRun(totals.inputTokens, totals.outputTokens, totals.runs);
  const failureRate = totals.runs > 0 ? (totals.failures / totals.runs) * 100 : 0;
  const toolErrorRate = totals.toolCalls > 0 ? (totals.toolErrors / totals.toolCalls) * 100 : 0;
  const activePeriod = UTILIZATION_PERIODS.find((period) => period.key === report.periodKey);
  const caption = activePeriod ? periodCaption(activePeriod) : `Over the last ${report.days} days`;
  const hourly = report.days <= 1;
  const active = activeSummary(report.cells);
  const modelTotal = report.byModel.reduce(
    (sum, row) => sum + row.inputTokens + row.outputTokens,
    0
  );
  const enabledAgents = report.agents.filter((agent) => agent.enabled);
  const disabledAgents = report.agents.filter((agent) => !agent.enabled);

  return (
    <div className="flex flex-col gap-5" data-wide-page>
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="text-xl font-semibold">My usage</h1>
        <p className="w-full text-sm text-gray-500 dark:text-gray-400">
          Everything done as you: the tokens your bots and your chats spend, bots' tasks, and every
          tool call made under your account — from a chat client, the chat here, or by a bot acting
          for you. Counts only, never content.
        </p>
      </header>

      {report.limits && <TokenLimitsCard limits={report.limits} />}

      {report.error && (
        <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200">
          {report.error}
        </p>
      )}

      <nav className="flex flex-wrap items-center gap-2" aria-label="Period" {...periodAnchor}>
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
      </nav>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4" {...statsAnchor}>
        <Stat
          label="Tokens"
          value={formatTokens(totalTokens)}
          hint={
            chatTokens > 0
              ? `${formatTokens(totals.inputTokens)} in · ${formatTokens(totals.outputTokens)} out · ${formatTokens(chatTokens)} in chat`
              : `${formatTokens(totals.inputTokens)} in · ${formatTokens(totals.outputTokens)} out`
          }
        />
        <Stat
          label="Bot tasks"
          value={totals.runs.toLocaleString('en-US')}
          hint={
            totals.failures > 0
              ? `${totals.failures.toLocaleString('en-US')} failed (${failureRate.toFixed(0)}%)`
              : totals.runs > 0
                ? 'none failed'
                : undefined
          }
        />
        <Stat
          label="Tool calls"
          value={totals.toolCalls.toLocaleString('en-US')}
          hint={
            totals.toolErrors > 0
              ? `${totals.toolErrors.toLocaleString('en-US')} failed (${toolErrorRate.toFixed(1)}%)`
              : totals.toolCalls > 0
                ? 'none failed'
                : undefined
          }
        />
        <Stat
          label="Tokens per task"
          value={perRun > 0 ? formatTokens(perRun) : '—'}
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

      <TokenBreakdownCard breakdown={report.breakdown} />

      <div className="grid gap-4 lg:grid-cols-2">
        <TokenSurfaceBreakdown tokens={report.surfaceTokens} documents={report.document} />
        <Leaderboard<ModelTokenRow>
          heading="Tokens by model"
          hint="Every model call made as you — chats, bots and optimizer passes alike."
          rows={report.byModel}
          empty="No model has been called in this period."
          keyOf={(row) => `${row.provider ?? ''}:${row.model ?? ''}`}
          labelOf={(row) => modelLabel(row.provider, row.model)}
          valueOf={(row) => row.inputTokens + row.outputTokens}
          formatValue={(row) => {
            const total = row.inputTokens + row.outputTokens;
            const share = modelTotal > 0 ? Math.round((total / modelTotal) * 100) : 0;
            return `${formatTokens(total)} · ${share}% · ${row.calls.toLocaleString('en-US')} calls`;
          }}
          barOf={(row, width) => (
            <TokenKindTrack counts={modelKinds(row)} filled={width} size="xs" />
          )}
          footer={<TokenKindLegend />}
        />
      </div>

      {report.voiceAvailable ||
      report.voice.speech.calls > 0 ||
      report.voice.transcription.calls > 0 ? (
        <VoiceUsageCard
          totals={report.voice}
          hint="Replies read aloud to you, and what you said to the chat by voice, over the period."
        />
      ) : null}

      {report.document.ocrReads + report.document.summaries + report.document.pictures > 0 ? (
        <DocumentUsageCard
          totals={report.document}
          hint="Files you uploaded that were read by OCR, summarized, or described: pages read, and what the model billed for the summaries."
        />
      ) : null}

      {report.imageAvailable || report.image.images > 0 ? (
        <ImageUsageCard
          totals={report.image}
          hint="Images drawn for you: how many, how much space they take, and what the image model billed, over the period."
        />
      ) : null}

      <figure className="rounded-lg border border-gray-200 p-4 dark:border-gray-800">
        <figcaption className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-gray-700 dark:text-gray-300">{caption}</span>
          <span className="ml-auto inline-flex overflow-hidden rounded-lg border border-gray-300 dark:border-gray-700">
            {USAGE_SERIES.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setSeries(option.key)}
                aria-pressed={series === option.key}
                className={`px-3 py-1 text-xs ${
                  series === option.key
                    ? 'bg-blue-600 font-medium text-white'
                    : 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-900'
                }`}
              >
                {option.label}
              </button>
            ))}
          </span>
        </figcaption>
        <UsageChart points={report.series} series={series} />
      </figure>

      <div className="grid gap-4 lg:grid-cols-2">
        <Leaderboard<TopAgentRow>
          heading="Top bots"
          hint="Your bots by total tokens spent over the period."
          rows={report.topAgents}
          empty="None of your bots had a task in this period."
          keyOf={(row) => row.agentId}
          labelOf={(row) => (
            <Link
              href={`/agents/${row.agentId}`}
              className="text-blue-600 hover:underline dark:text-blue-400"
            >
              {row.name}
            </Link>
          )}
          valueOf={(row) => row.inputTokens + row.outputTokens}
          formatValue={(row) => formatTokens(row.inputTokens + row.outputTokens)}
        />
        <Leaderboard<EfficientAgentRow>
          heading="Most efficient bots"
          hint="Your bots' tool calls per 1,000 tokens, among tasks that got done — real work per token, not just cheap tasks."
          rows={report.efficientAgents}
          empty="None of your bots have 3 or more done tasks in this period yet."
          keyOf={(row) => row.agentId}
          labelOf={(row) => (
            <Link
              href={`/agents/${row.agentId}`}
              className="text-blue-600 hover:underline dark:text-blue-400"
            >
              {row.name}
            </Link>
          )}
          valueOf={(row) => row.efficiency}
          formatValue={(row) =>
            `${row.efficiency.toFixed(1)} / 1k · ${formatTokens(row.tokensPerRun)}/task`
          }
          barClassName="bg-emerald-500"
        />
      </div>

      <Leaderboard<OrgToolRow>
        heading="Top tools"
        hint="Your most-called tools over the period — from a chat client and by your bots."
        rows={report.topTools}
        empty="No tool has been called in this period."
        keyOf={(row) => row.tool}
        labelOf={(row) => row.tool}
        valueOf={(row) => row.calls}
        formatValue={(row) =>
          row.errors > 0
            ? `${row.calls.toLocaleString('en-US')} (${row.errors.toLocaleString('en-US')} failed)`
            : row.calls.toLocaleString('en-US')
        }
      />

      <Leaderboard<OrgToolRow>
        heading="Tools failing most"
        hint="Among your most-called tools, the ones that failed — a call counts as failed when the tool answered with an error."
        rows={failingMost(report.topTools)}
        empty="None of your most-called tools failed in this period."
        keyOf={(row) => row.tool}
        labelOf={(row) => row.tool}
        valueOf={(row) => row.errors}
        formatValue={(row) =>
          `${row.errors.toLocaleString('en-US')} of ${row.calls.toLocaleString('en-US')} failed`
        }
        barClassName="bg-red-500"
      />

      {report.attention.length > 0 && (
        <section className="rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
          <h2 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            Needs attention
          </h2>
          <p className="mb-3 text-xs text-amber-800/80 dark:text-amber-300/80">
            The same bot stopping at the same step for the same kind of reason. Open the bot and run{' '}
            <span className="font-medium">Improve</span> to have your org&rsquo;s model look at why.
          </p>
          <ul className="space-y-2">
            {report.attention.map((signature) => (
              <li
                key={`${signature.agentId}:${signature.stepName}:${signature.errorKind}:${signature.outcomeCode}`}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm"
              >
                <Link
                  href={`/agents/${signature.agentId}#improve`}
                  className="font-medium text-blue-700 hover:underline dark:text-blue-300"
                >
                  {signature.agentName}
                </Link>
                <span className="text-amber-900 dark:text-amber-200">
                  {signature.stepName ? (
                    <>
                      stops at{' '}
                      <span className="font-medium">&ldquo;{signature.stepName}&rdquo;</span>,{' '}
                    </>
                  ) : null}
                  {failureKindLabel(signature.errorKind)}
                  {signature.outcomeCode ? (
                    <span className="ml-1 font-mono text-xs text-amber-800/80 dark:text-amber-300/80">
                      {signature.outcomeCode}
                    </span>
                  ) : null}
                </span>
                <span className="tabular-nums text-amber-800/80 dark:text-amber-300/80">
                  ×{signature.count}
                </span>
                <span className="text-xs text-amber-800/70 dark:text-amber-300/70">
                  last {new Date(signature.lastAt).toLocaleString()}
                </span>
                {signature.lastError ? (
                  <span
                    className="w-full truncate text-xs text-amber-900/80 dark:text-amber-200/80"
                    title={signature.lastError}
                  >
                    {signature.lastError}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">By bot</h2>
          {disabledAgents.length > 0 && (
            <button
              type="button"
              onClick={() => setShowDisabled((value) => !value)}
              aria-pressed={showDisabled}
              className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              {showDisabled ? 'Hide' : 'Show'} {disabledAgents.length} off
            </button>
          )}
        </div>
        {report.agents.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            You have no bots yet.{' '}
            <Link href={`/agents/new`} className="text-blue-600 hover:underline">
              Create one
            </Link>
            .
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {enabledAgents.length > 0 ? (
              <AgentTable agents={enabledAgents} />
            ) : (
              <p className="text-sm text-gray-500 dark:text-gray-400">All your bots are off.</p>
            )}
            {showDisabled && disabledAgents.length > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
                  Off
                </h3>
                <AgentTable agents={disabledAgents} />
              </div>
            )}
          </div>
        )}
        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
          Days are calendar days in {report.timeZone}; a bar shows one{' '}
          {activePeriod && activePeriod.days <= 1 ? "hour's" : "day's"} tasks with that{' '}
          {activePeriod && activePeriod.days <= 1 ? 'hour' : 'day'}&rsquo;s tool calls and tokens.
        </p>
      </section>
    </div>
  );
}
