/**
 * why: Tasks is what the page opens on, so it is the tab the address does
 * not name.
 */

import { isTask, lookedAtLine, taskCount } from '@/lib/bots/task-words';

export type BotTab = 'tasks' | 'watches' | 'knows' | 'may' | 'usage' | 'team';

export interface BotTabItem {
  id: BotTab;
  label: string;
}

const LABELS: Record<BotTab, string> = {
  tasks: 'Tasks',
  watches: 'Watches',
  knows: 'What it knows',
  may: 'What it may do',
  usage: 'Usage',
  team: 'Team',
};

/**
 * invariant: everyone who can see the bot has every tab. What only its owner
 * may change is left out of the tab's content, not the row.
 */
export function botTabs(): BotTabItem[] {
  const ids: BotTab[] = ['tasks', 'watches', 'knows', 'may', 'usage', 'team'];
  return ids.map((id) => ({ id, label: LABELS[id] }));
}

/** why: an address written before a tab was renamed still names it the old way. */
const OLD_TAB_NAMES: Record<string, BotTab> = { shared: 'team' };

/**
 * why: an old link to "Shared with" (`?tab=shared`) opens Team, where
 * sharing is.
 */
export function tabFromParam(param: string | null, tabs: BotTabItem[]): BotTab {
  const asked = param === null ? null : (OLD_TAB_NAMES[param] ?? param);
  return tabs.find((tab) => tab.id === asked)?.id ?? 'tasks';
}

/** example: `?tab=knows`, and for Tasks no `tab` at all ('' when nothing is left). */
export function tabQuery(tab: BotTab, search: string): string {
  const params = new URLSearchParams(search);
  if (tab === 'tasks') params.delete('tab');
  else params.set('tab', tab);
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function tabForKey(key: string, current: BotTab, tabs: BotTabItem[]): BotTab | null {
  const index = tabs.findIndex((tab) => tab.id === current);
  if (index < 0) return null;
  const last = tabs.length - 1;
  const to =
    key === 'ArrowRight'
      ? index === last
        ? 0
        : index + 1
      : key === 'ArrowLeft'
        ? index === 0
          ? last
          : index - 1
        : key === 'Home'
          ? 0
          : key === 'End'
            ? last
            : null;
  return to === null ? null : tabs[to]!.id;
}

const HASH_TABS: Record<string, BotTab> = { improve: 'knows' };

/**
 * why: a link written before the page had tabs names a place with `#…`
 * (the usage page's "Improve" goes to `#improve`).
 *
 * invariant: null when the address names no such place, or one on a tab
 * this viewer lacks.
 */
export function tabForHash(hash: string, tabs: BotTabItem[]): BotTab | null {
  const named = HASH_TABS[hash.replace(/^#/, '')];
  return named && tabs.some((tab) => tab.id === named) ? named : null;
}

export type BotStatusTone = 'off' | 'waiting' | 'working' | 'free';

export interface BotStatus {
  tone: BotStatusTone;
  line: string;
}

/**
 * why: a bot that is off starts nothing, whatever is left in its queue, so
 * off says so and nothing else. A task waiting for the person comes before
 * the work in hand, since it is the one thing here that needs them.
 */
export function botStatus(
  enabled: boolean,
  live: readonly { status: 'queued' | 'running' | 'waiting'; count: number }[]
): BotStatus {
  if (!enabled) return { tone: 'off', line: 'Off' };
  const count = (status: string) =>
    live.filter((row) => row.status === status).reduce((sum, row) => sum + row.count, 0);
  if (count('waiting') > 0) return { tone: 'waiting', line: 'Waiting for you' };
  const working = count('running') + count('queued');
  if (working > 0) return { tone: 'working', line: `Working on ${taskCount(working)}` };
  return { tone: 'free', line: 'Free' };
}

/**
 * why: a bot that is off answers nobody, so the button is shown but cannot
 * be pressed, and says why.
 */
export function messageButton(
  agentId: string,
  enabled: boolean
): { href: string; reason: null } | { href: null; reason: string } {
  return enabled
    ? { href: `/chat/new?agent=${encodeURIComponent(agentId)}`, reason: null }
    : { href: null, reason: 'It is off. Turn it on to message it.' };
}

/**
 * why: a bot that only ever starts from something it watches expects what
 * arrived, and started by hand it has none of it: a confusing failure
 * rather than a try-out, so the menu leaves it out there.
 */
export function canStartByHand(watchKinds: readonly string[]): boolean {
  return watchKinds.length === 0 || watchKinds.some((kind) => kind !== 'event');
}

/** invariant: how many of the bot's latest pieces of work the page reads to fill the Tasks tab. */
export const RECENT_WINDOW = 50;
/** why: this many tasks make the tab's list worth having without reading further back. */
export const TASK_ROWS = 10;

/**
 * why: a bot that watches a busy inbox mostly finds nothing to do, and a
 * window full of that holds few tasks. The page then asks for the latest
 * tasks by themselves.
 */
export function needsOlderTasks(recent: readonly { status: string }[]): boolean {
  return (
    recent.length >= RECENT_WINDOW && recent.filter((run) => isTask(run.status)).length < TASK_ROWS
  );
}

export interface TasksView<Run> {
  /** invariant: newest first. */
  rows: Run[];
  /** invariant: null unless some of what it looked at needed nothing. */
  line: string | null;
  /** invariant: true when there may be older work than the page read; the full history has it. */
  more: boolean;
}

/**
 * invariant: `recent` is the bot's latest work of every kind, newest first.
 * `latestTasks` is the latest tasks alone, read when `needsOlderTasks` said
 * the window was short of them.
 */
export function tasksView<Run extends { status: string }>(
  recent: readonly Run[],
  latestTasks: readonly Run[] | null = null
): TasksView<Run> {
  const inWindow = recent.filter((run) => isTask(run.status));
  return {
    rows: [...(latestTasks ?? inWindow)],
    line: lookedAtLine(recent.length, inWindow.length),
    more: recent.length >= RECENT_WINDOW,
  };
}
