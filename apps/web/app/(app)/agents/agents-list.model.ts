/**
 * why: "Check for work now" is not offered on a bot whose only watches are
 * events. Starting one without its event leaves every detail the event would
 * have brought unfilled, which is a confusing failure, not a test.
 *
 * why: Delete is the owner's alone, and asks first, because it takes the
 * bot's task history with it.
 *
 * security: a bot shared so the viewer can only ask it has Message and
 * nothing else: no menu, no page of its own, and no word on what its owner
 * has it doing, only whether it is off.
 *
 * invariant: a bot that is off cannot be messaged; the button stays, greyed,
 * and says why. One thing at a time: while a request for a bot is out, that
 * bot's menu and buttons wait for the answer.
 */

export type CardStatus = 'off' | 'waiting' | 'working' | 'free';

export interface CardLive {
  queued: number;
  running: number;
  waiting: number;
}

/**
 * why: off wins, since a bot that is off picks nothing up, whatever it still
 * has lying about. Then a task waiting on a person, because that is the one
 * the viewer can do something about.
 */
export function cardStatus(enabled: boolean, live: CardLive | undefined): CardStatus {
  if (!enabled) return 'off';
  if (!live) return 'free';
  if (live.waiting > 0) return 'waiting';
  if (live.queued > 0 || live.running > 0) return 'working';
  return 'free';
}

const STATUS_WORD: Record<CardStatus, string> = {
  off: 'Off',
  waiting: 'Waiting for you',
  working: 'Working',
  free: 'Free',
};

export function statusWord(status: CardStatus): string {
  return STATUS_WORD[status];
}

export interface CardWatch {
  summary: string;
  enabled: boolean;
}

export const WATCHES_SHOWN = 2;

/**
 * example: "Watches: New mail arrives · Every weekday at 8:00", the first two
 * named and the rest counted.
 *
 * invariant: a watch that is switched off is not watched.
 */
export function watchesLine(watches: readonly CardWatch[]): string {
  const on = watches.filter((watch) => watch.enabled).map((watch) => watch.summary);
  if (on.length === 0) return 'Only works when asked';
  const more = on.length - WATCHES_SHOWN;
  return `Watches: ${on.slice(0, WATCHES_SHOWN).join(' · ')}${more > 0 ? ` and ${more} more` : ''}`;
}

export function messageHref(agentId: string): string {
  return `/chat/new?agent=${agentId}`;
}

export const MESSAGE_OFF_REASON = 'This bot is off. Turn it on to message it.';

export const MESSAGE_OFF_ASKER_REASON = 'This bot is off. Its owner can turn it on.';

export type MenuAction = 'start' | 'edit' | 'toggle' | 'delete';

export interface MenuEntry {
  action: MenuAction;
  label: string;
}

export interface CardBot {
  enabled: boolean;
  /** invariant: someone else's bot the viewer holds access to. */
  shared: boolean;
  /**
   * invariant: shared so the viewer can ask it, and no more. Nothing of it is
   * theirs to start, edit or switch.
   */
  askOnly?: boolean;
  watchKinds: readonly string[];
}

export function canStartTask(watchKinds: readonly string[]): boolean {
  return watchKinds.length === 0 || watchKinds.some((kind) => kind !== 'event');
}

export function menuEntries(bot: CardBot): MenuEntry[] {
  if (bot.askOnly) return [];
  const entries: (MenuEntry | null)[] = [
    canStartTask(bot.watchKinds) ? { action: 'start', label: 'Check for work now' } : null,
    { action: 'edit', label: 'Edit' },
    { action: 'toggle', label: bot.enabled ? 'Turn off' : 'Turn on' },
    bot.shared ? null : { action: 'delete', label: 'Delete' },
  ];
  return entries.filter((entry): entry is MenuEntry => entry !== null);
}

export type StartAnswer =
  | { kind: 'started'; runId: string | null }
  | { kind: 'needs-confirm'; message: string }
  | { kind: 'error'; message: string };

export interface ListState {
  /** invariant: the id of the bot whose menu is open. */
  menuFor: string | null;
  /** invariant: the id of the bot a request is out for. */
  busy: string | null;

  error: string | null;
  /** invariant: `runId` is null when the server did not name the task. */
  started: { agentId: string; runId: string | null } | null;
  /**
   * invariant: set while the bot already has a task going and the person is
   * asked whether to line up another.
   */
  confirmStart: { agentId: string; name: string; message: string } | null;
  /** invariant: the bot the person asked to delete, until they confirm or back out. */
  deleting: { agentId: string; name: string } | null;
}

export type ListAction =
  | { type: 'menuToggled'; agentId: string }
  | { type: 'menuClosed' }
  | { type: 'startSent'; agentId: string }
  | { type: 'startAnswered'; agentId: string; name: string; answer: StartAnswer }
  | { type: 'confirmStartCancelled' }
  | { type: 'toggleSent'; agentId: string }
  | { type: 'toggleAnswered'; error: string | null }
  | { type: 'deleteAsked'; agentId: string; name: string }
  | { type: 'deleteCancelled' }
  | { type: 'deleteSent'; agentId: string }
  | { type: 'deleteAnswered'; error: string | null };

export function init(): ListState {
  return {
    menuFor: null,
    busy: null,
    error: null,
    started: null,
    confirmStart: null,
    deleting: null,
  };
}

export function reducer(state: ListState, action: ListAction): ListState {
  switch (action.type) {
    case 'menuToggled':
      return { ...state, menuFor: state.menuFor === action.agentId ? null : action.agentId };
    case 'menuClosed':
      return state.menuFor === null ? state : { ...state, menuFor: null };
    case 'startSent':
      return { ...state, menuFor: null, busy: action.agentId, error: null, started: null };
    case 'startAnswered': {
      const settled = { ...state, busy: null };
      switch (action.answer.kind) {
        case 'needs-confirm':
          return {
            ...settled,
            confirmStart: {
              agentId: action.agentId,
              name: action.name,
              message: action.answer.message,
            },
          };
        case 'error':
          // why: the question was answered by a refusal, so it goes away with
          // it.
          return { ...settled, confirmStart: null, error: action.answer.message };
        case 'started':
          return {
            ...settled,
            confirmStart: null,
            started: { agentId: action.agentId, runId: action.answer.runId },
          };
      }
      return settled;
    }
    case 'confirmStartCancelled':
      return { ...state, confirmStart: null };
    case 'toggleSent':
      return { ...state, menuFor: null, busy: action.agentId, error: null };
    case 'toggleAnswered':
      return { ...state, busy: null, error: action.error };
    case 'deleteAsked':
      return {
        ...state,
        menuFor: null,
        error: null,
        deleting: { agentId: action.agentId, name: action.name },
      };
    case 'deleteCancelled':
      return { ...state, deleting: null };
    case 'deleteSent':
      return { ...state, busy: action.agentId, error: null };
    case 'deleteAnswered':
      // why: refused or done, the question is over. A refusal says why over
      // the cards.
      return { ...state, busy: null, deleting: null, error: action.error };
  }
}

export function isBusy(state: ListState, agentId: string): boolean {
  return state.busy === agentId;
}

export function startedFor(state: ListState, agentId: string): { href: string | null } | null {
  if (state.started?.agentId !== agentId) return null;
  const { runId } = state.started;
  return { href: runId ? `/agents/${agentId}/runs/${runId}` : null };
}
