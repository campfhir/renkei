/**
 * The bot cards on the bots page: what each card says and offers, and what
 * the list does when a person presses something on one.
 *
 * A card reads like a teammate: a face, a name, one status word (Off,
 * Waiting for you, Working, Free), the bot's job, what it watches in one
 * quiet line, and one button, Message. Everything else a person can do to
 * a bot from here sits behind the card's "more" menu: start a task now,
 * edit, turn on or off, delete.
 *
 * The rules:
 * - "Check for work now" is not offered on a bot whose only watches are
 *   events: starting one without its event leaves every detail the event
 *   would have brought unfilled, which is a confusing failure, not a test.
 * - A bot that is off cannot be messaged; the button stays, greyed, and
 *   says why.
 * - Delete is the owner's alone, and asks first: it takes the bot's task
 *   history with it.
 * - A bot shared so the viewer can only ask it has Message and nothing
 *   else: no menu, no page of its own, and no word on what its owner has
 *   it doing — only whether it is off.
 * - One thing at a time: while a request for a bot is out, that bot's menu
 *   and buttons wait for the answer.
 *
 * Pure: the component makes the calls and dispatches what the person did
 * and what the server answered.
 */

/* ───────────────────────── What a card says ───────────────────────── */

export type CardStatus = 'off' | 'waiting' | 'working' | 'free';

/** What a bot has live right now, as the overview counted it. */
export interface CardLive {
  queued: number;
  running: number;
  waiting: number;
}

/**
 * The one status a card shows. Off wins: a bot that is off picks nothing
 * up, whatever it still has lying about. Then a task waiting on a person,
 * because that is the one the viewer can do something about; then work
 * under way or up next; otherwise the bot is free.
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

/** A watch as the card needs it: its one-sentence summary, and whether it is on. */
export interface CardWatch {
  summary: string;
  enabled: boolean;
}

/** How many watches the line names before it says "and n more". */
export const WATCHES_SHOWN = 2;

/**
 * What the bot watches, in one line: "Watches: New mail arrives · Every
 * weekday at 8:00", the first two named and the rest counted. A watch
 * that is switched off is not watched. A bot with nothing to watch only
 * works when someone asks it.
 */
export function watchesLine(watches: readonly CardWatch[]): string {
  const on = watches.filter((watch) => watch.enabled).map((watch) => watch.summary);
  if (on.length === 0) return 'Only works when asked';
  const more = on.length - WATCHES_SHOWN;
  return `Watches: ${on.slice(0, WATCHES_SHOWN).join(' · ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/** Where "Message" goes: a new chat with the bot. */
export function messageHref(agentId: string): string {
  return `/chat/new?agent=${agentId}`;
}

/** Why "Message" is greyed on a bot that is off. */
export const MESSAGE_OFF_REASON = 'This bot is off. Turn it on to message it.';
/** The same, on a bot that is someone else's to turn on. */
export const MESSAGE_OFF_ASKER_REASON = 'This bot is off. Its owner can turn it on.';

/* ───────────────────────── What a card offers ───────────────────────── */

export type MenuAction = 'start' | 'edit' | 'toggle' | 'delete';

export interface MenuEntry {
  action: MenuAction;
  label: string;
}

/** What the menu needs to know about a bot. */
export interface CardBot {
  enabled: boolean;
  /** Someone else's bot the viewer holds access to. */
  shared: boolean;
  /** Shared so the viewer can ask it, and no more: nothing of it is theirs to start, edit or switch. */
  askOnly?: boolean;
  /** The kind of each of its watches. */
  watchKinds: readonly string[];
}

/** Whether a task can be started by hand: not on a bot that only reacts to events. */
export function canStartTask(watchKinds: readonly string[]): boolean {
  return watchKinds.length === 0 || watchKinds.some((kind) => kind !== 'event');
}

/** The card's menu, top to bottom. */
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

/* ───────────────────────── What the list does ───────────────────────── */

/** How starting a task was answered (lib/agents/invoke-client.ts). */
export type StartAnswer =
  | { kind: 'started'; runId: string | null }
  | { kind: 'needs-confirm'; message: string }
  | { kind: 'error'; message: string };

export interface ListState {
  /** The bot whose menu is open. */
  menuFor: string | null;
  /** The bot a request is out for. */
  busy: string | null;
  /** Why the last request was refused, shown over the cards. */
  error: string | null;
  /** The bot a task was just started for, and the task when the server named it. */
  started: { agentId: string; runId: string | null } | null;
  /** The bot already has a task going: asking whether to line up another. */
  confirmStart: { agentId: string; name: string; message: string } | null;
  /** The bot the person asked to delete, until they confirm or back out. */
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
          // The question was answered by a refusal: it goes away with it.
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
      // Refused or done, the question is over; a refusal says why over the cards.
      return { ...state, busy: null, deleting: null, error: action.error };
  }
}

/** Whether this bot's buttons wait: a request for it is out. */
export function isBusy(state: ListState, agentId: string): boolean {
  return state.busy === agentId;
}

/** The task just started for this bot: its page when the server named it, else null. */
export function startedFor(state: ListState, agentId: string): { href: string | null } | null {
  if (state.started?.agentId !== agentId) return null;
  const { runId } = state.started;
  return { href: runId ? `/agents/${agentId}/runs/${runId}` : null };
}
