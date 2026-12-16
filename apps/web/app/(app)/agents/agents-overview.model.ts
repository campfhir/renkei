/**
 * invariant: stuck means a task has sat up next or being worked on longer
 * than STUCK_AFTER_MS, the stuck-run janitor's horizon
 * (apps/worker-agents/src/maintenance.ts): a healthy bot's task has started
 * and finished well inside it. A waiting task is not stuck, it is waiting on
 * a person (an approval or a question), so it reads "waiting for you"
 * instead.
 *
 * example: a bot with one task in a state says that task by name when it has
 * one ("Working on “Reply to Acme”"); with several, or one nothing has named,
 * it counts them.
 */

import type { LiveRunCount } from '@/lib/agents/runs-view';
import { taskCount } from '@/lib/bots/task-words';

import { STUCK_AFTER_MS } from '@/lib/agents/stuck';
export { STUCK_AFTER_MS };

export type OverviewState = 'stuck' | 'needs-you' | 'busy' | 'idle';

export interface OverviewAgent {
  id: string;
  name: string;
  enabled: boolean;
  /** invariant: shared with the viewer by its owner, rather than the viewer's own. */
  shared: boolean;
}

export interface OverviewRow {
  agentId: string;
  name: string;
  enabled: boolean;
  shared: boolean;
  queued: number;
  running: number;
  waiting: number;
  state: OverviewState;
  /** example: "Working on 1 task · 2 up next", or "Free" when it has nothing live. */
  doing: string;
  /** invariant: set only when it has exactly one waiting task and that task is named. */
  waitingName: string | null;
  /** example: "2 d", how long its oldest live task has existed. Null when idle. */
  oldestAge: string | null;
  /** invariant: the task list, filtered to what the state is about. */
  href: string;
}

export interface WaitingLine {
  agentId: string;
  name: string;
  /**
   * example: "needs your go-ahead on 2 tasks", or on the one task by name,
   * "needs your go-ahead on “Chase the invoice”".
   */
  needs: string;
  /** invariant: the bot's waiting tasks. */
  href: string;
}

export interface Overview {
  /** invariant: every bot, the ones needing attention first. */
  rows: OverviewRow[];
  /** invariant: only the bots with something live: what "Working now" lists. */
  working: OverviewRow[];
  /** invariant: a count of bots with something stuck. */
  stuck: number;
  /** invariant: a count of bots with a task waiting on the viewer. */
  needsYou: number;
  /** invariant: a count of live tasks across every bot. */
  live: number;
}

const ORDER: Record<OverviewState, number> = { stuck: 0, 'needs-you': 1, busy: 2, idle: 3 };

/** example: "45 s", "12 min", "3 h", "4 d": the largest whole unit, rounded down. */
export function ageWords(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/**
 * invariant: a name only when there is exactly one task (the oldest is then
 * that one) and something has named it.
 */
function onlyTaskName(count: LiveRunCount | undefined): string | null {
  if (!count || count.count !== 1) return null;
  return count.oldestTitle?.trim() || null;
}

function rowFor(agent: OverviewAgent, counts: LiveRunCount[], nowMs: number): OverviewRow {
  const of = (status: LiveRunCount['status']) => counts.find((c) => c.status === status);
  const queued = of('queued');
  const running = of('running');
  const waiting = of('waiting');
  const ageOf = (count: LiveRunCount | undefined) =>
    count ? nowMs - Date.parse(count.oldestCreatedAt) : null;

  const stuckQueued = (ageOf(queued) ?? 0) > STUCK_AFTER_MS;
  const stuckRunning = (ageOf(running) ?? 0) > STUCK_AFTER_MS;
  const state: OverviewState =
    stuckQueued || stuckRunning
      ? 'stuck'
      : waiting
        ? 'needs-you'
        : queued || running
          ? 'busy'
          : 'idle';

  const runningName = onlyTaskName(running);
  const parts = [
    running ? `Working on ${runningName ? `“${runningName}”` : taskCount(running.count)}` : null,
    queued ? `${queued.count} up next` : null,
    waiting ? `${waiting.count} waiting for you` : null,
  ].filter((part): part is string => part !== null);

  const ages = [ageOf(queued), ageOf(running), ageOf(waiting)].filter(
    (age): age is number => age !== null
  );
  const runs = `/agents/${agent.id}/runs`;

  const href =
    state === 'stuck'
      ? `${runs}?status=stuck`
      : state === 'needs-you'
        ? `${runs}?status=waiting`
        : runs;

  return {
    agentId: agent.id,
    name: agent.name,
    enabled: agent.enabled,
    shared: agent.shared,
    queued: queued?.count ?? 0,
    running: running?.count ?? 0,
    waiting: waiting?.count ?? 0,
    state,
    doing: parts.length > 0 ? parts.join(' · ') : 'Free',
    waitingName: onlyTaskName(waiting),
    oldestAge: ages.length > 0 ? ageWords(Math.max(...ages)) : null,
    href,
  };
}

/**
 * invariant: the rows needing attention come first: stuck, then waiting on
 * the viewer, then busy, then idle, and by name within each.
 */
export function overviewOf(
  agents: readonly OverviewAgent[],
  counts: readonly LiveRunCount[],
  nowMs: number
): Overview {
  const rows = agents
    .map((agent) =>
      rowFor(
        agent,
        counts.filter((count) => count.agentId === agent.id),
        nowMs
      )
    )
    .sort(
      (a, b) =>
        ORDER[a.state] - ORDER[b.state] ||
        a.name.localeCompare(b.name) ||
        a.agentId.localeCompare(b.agentId)
    );
  return {
    rows,
    working: rows.filter((row) => row.state !== 'idle'),
    stuck: rows.filter((row) => row.state === 'stuck').length,
    needsYou: rows.filter((row) => row.state === 'needs-you').length,
    live: rows.reduce((sum, row) => sum + row.queued + row.running + row.waiting, 0),
  };
}

export function overviewHeadline(overview: Overview): string {
  if (overview.live === 0) return 'Nobody is working on anything right now.';
  const parts = [
    overview.stuck > 0 ? `${overview.stuck} ${overview.stuck === 1 ? 'bot' : 'bots'} stuck` : null,
    overview.needsYou > 0 ? `${overview.needsYou} waiting for you` : null,
  ].filter((part): part is string => part !== null);
  const tasks = `${taskCount(overview.live)} under way`;
  return parts.length > 0 ? `${tasks} — ${parts.join(', ')}.` : `${tasks}.`;
}

/**
 * why: a stuck bot with a task waiting is on the strip too: being stuck does
 * not answer the question it asked.
 *
 * invariant: empty when nothing waits, and the page then draws no strip at
 * all.
 */
export function waitingLines(overview: Overview): WaitingLine[] {
  return overview.rows
    .filter((row) => row.waiting > 0)
    .map((row) => ({
      agentId: row.agentId,
      name: row.name,
      needs: `needs your go-ahead on ${
        row.waitingName ? `“${row.waitingName}”` : taskCount(row.waiting)
      }`,
      href: `/agents/${row.agentId}/runs?status=waiting`,
    }));
}
