/**
 * What the bots page says about work under way: for every bot the viewer
 * can see, what it has up next, is working on and has waiting right now,
 * and whether any of it looks stuck. From that come the page's two top
 * pieces: the "Waiting for you" strip (one line per bot with a task that
 * waits on a person's go-ahead) and "Working now" (only the bots with
 * something live, the ones needing attention first). A bot with one task
 * in a state says that task by name when it has one ("Working on “Reply
 * to Acme”"); with several, or one nothing has named, it counts them. A
 * pure projection of
 * the bots and their live-run counts (runs-view.ts listLiveRunCounts); the
 * page passes the clock in.
 *
 * Stuck means a task has sat up next or being worked on longer than
 * STUCK_AFTER_MS — the stuck-run janitor's horizon
 * (apps/worker-agents/src/maintenance.ts): a healthy bot's task has started and
 * finished well inside it. A waiting task is not stuck, it is waiting on
 * a person (an approval or a question), so it reads "waiting for you"
 * instead.
 */

import type { LiveRunCount } from '@/lib/agents/runs-view';
import { taskCount } from '@/lib/bots/task-words';

// The same horizon halting a run uses (lib/agents/stuck.ts).
import { STUCK_AFTER_MS } from '@/lib/agents/stuck';
export { STUCK_AFTER_MS };

export type OverviewState = 'stuck' | 'needs-you' | 'busy' | 'idle';

export interface OverviewAgent {
  id: string;
  name: string;
  enabled: boolean;
  /** Shared with the viewer by its owner, rather than the viewer's own. */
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
  /**
   * What it is doing, in words: "Working on 1 task · 2 up next", or
   * "Free" when it has nothing live.
   */
  doing: string;
  /** The name of its one waiting task, when it has exactly one and it is named. */
  waitingName: string | null;
  /** How long its oldest live task has existed ("2 d"), or null when idle. */
  oldestAge: string | null;
  /** The task list to open, filtered to what the state is about. */
  href: string;
}

/** One line of the "Waiting for you" strip: a bot and what it waits for. */
export interface WaitingLine {
  agentId: string;
  name: string;
  /**
   * What follows the name: "needs your go-ahead on 2 tasks", or on the
   * one task by name, "needs your go-ahead on “Chase the invoice”".
   */
  needs: string;
  /** The bot's waiting tasks. */
  href: string;
}

export interface Overview {
  /** Every bot, the ones needing attention first. */
  rows: OverviewRow[];
  /** Only the bots with something live: what "Working now" lists. */
  working: OverviewRow[];
  /** Bots with something stuck. */
  stuck: number;
  /** Bots with a task waiting on the viewer. */
  needsYou: number;
  /** Live tasks across every bot. */
  live: number;
}

const ORDER: Record<OverviewState, number> = { stuck: 0, 'needs-you': 1, busy: 2, idle: 3 };

/** "45 s", "12 min", "3 h", "4 d": the largest whole unit, rounded down. */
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
 * The name of the one task these counts stand for: only when there is
 * exactly one (the oldest is then that one) and something has named it.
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

  // What it is on first, then what is behind that, then what waits on a person.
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
  // Open the tasks behind the state: the stuck ones (the Stuck quick filter,
  // run-views.ts), or the waiting ones.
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
 * One row per bot, the ones needing attention first — stuck, then
 * waiting on the viewer, then busy, then idle — and by name within each.
 * `working` is the same rows without the idle ones.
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

/**
 * The line beside "Working now": how much is under way and what needs
 * attention, or that nobody is working.
 */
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
 * The "Waiting for you" strip: one line per bot that has a task waiting
 * on a go-ahead, in the overview's order, each opening that bot's waiting
 * tasks. A stuck bot with a task waiting is on it too: being stuck does
 * not answer the question it asked. Empty when nothing waits, and the
 * page then draws no strip at all.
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
