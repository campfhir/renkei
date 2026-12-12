/**
 * Who a bot is shared with: the owner's Shared with tab and the dialog it
 * opens to share the bot with one more person, or to change how it is
 * shared with one who has it.
 *
 * A share is one person and two answers:
 * - What they can do. "Ask it": message the bot and bring it into their
 *   chats, without seeing its instructions, what it knows or its owner's
 *   tasks. "Manage it": see and change everything, as the owner does.
 * - For a person who can ask: what happens when they ask for something
 *   that changes data. "Don't allow" (the bot only looks things up for
 *   them), "Ask me first" (the change waits for the owner) or "Allow"
 *   (the bot's own permissions apply, as if the owner had asked). Either
 *   way the bot does the work as its owner, on the owner's accounts.
 *
 * The rules:
 * - A new share starts as the careful one: can ask, ask me first, no end
 *   date.
 * - The picker offers the people the bot is not shared with yet; a person
 *   who has it is changed from their own row, where the person is fixed.
 * - Share is off until a person is chosen, and while a request is out.
 * - Changing a share keeps its end date unless another is chosen. A
 *   lapsed share has none to keep: changing it shares the bot again.
 * - A person who can manage carries no rule about changes; the request
 *   sends the careful one, so making them an asker later starts there.
 * - A refused save keeps the dialog as it was and says why; a refused
 *   removal keeps the row.
 * - Lapsed shares stay listed, under the live ones, until removed.
 *
 * Pure: the component makes the calls, and passes the time in.
 */

export type ShareAccess = 'ask' | 'manage';
export type ShareChanges = 'deny' | 'ask' | 'allow';

/** One row of the list, as the server gives it (lib/agents/access-grants.ts). */
export interface Share {
  id: string;
  granteeSubject: string;
  granteeName: string | null;
  granteeEmail: string | null;
  access: ShareAccess;
  changes: ShareChanges;
  expiresAt: string | null;
  expired: boolean;
}

/** A person of the organization the bot could be shared with. */
export interface Person {
  subject: string;
  email: string;
  displayName: string | null;
}

/* ───────────────────────── The words ───────────────────────── */

export const ACCESS_CHOICES: { value: ShareAccess; label: string; detail: string }[] = [
  {
    value: 'ask',
    label: 'Ask it',
    detail:
      'They can message it and bring it into their chats. They don’t see its instructions, what it knows or your tasks.',
  },
  {
    value: 'manage',
    label: 'Manage it',
    detail: 'They see and can change everything about it, as you do, your tasks included.',
  },
];

export const CHANGES_CHOICES: { value: ShareChanges; label: string; detail: string }[] = [
  {
    value: 'deny',
    label: 'Don’t allow',
    detail: 'It only looks things up for them, and says it can’t change anything.',
  },
  {
    value: 'ask',
    label: 'Ask me first',
    detail: 'The change waits until you approve it.',
  },
  {
    value: 'allow',
    label: 'Allow',
    detail: 'It does what it may do for you, without asking.',
  },
];

/** Under the choices: whose hands the work is in, whoever asked. */
export const WORKS_AS_YOU =
  'This bot does the work as you, on your accounts, not as the person who asked.';

/** How long a share lasts; 'keep' is only offered when changing one that has an end date. */
export type Expiry = 'keep' | 'none' | '1' | '7' | '30';

const EXPIRY_LABEL: Record<Exclude<Expiry, 'keep'>, string> = {
  none: 'No end date',
  '1': '1 day',
  '7': '7 days',
  '30': '30 days',
};

/** A person as a line: their name, with the address that tells two of a name apart. */
export function personLabel(person: { name: string | null; email: string | null }): string {
  if (person.name && person.email) return `${person.name} (${person.email})`;
  return person.name ?? person.email ?? 'Someone';
}

/** What a share lets its person do, in a line for the list. */
export function shareLine(share: Pick<Share, 'access' | 'changes'>): string {
  if (share.access === 'manage') return 'Can manage it';
  switch (share.changes) {
    case 'deny':
      return 'Can ask it · no changes';
    case 'allow':
      return 'Can ask it · changes allowed';
    default:
      return 'Can ask it · changes ask you first';
  }
}

/* ───────────────────────── State ───────────────────────── */

export interface DialogState {
  /** The share being changed; null when sharing with someone new. */
  editing: Share | null;
  person: string;
  access: ShareAccess;
  changes: ShareChanges;
  expiry: Expiry;
  saving: boolean;
  error: string | null;
}

export interface SharingState {
  /** Null until the list has been read. */
  shares: Share[] | null;
  people: Person[];
  /** Why the list could not be read. */
  loadError: string | null;
  dialog: DialogState | null;
  /** The share whose removal is out. */
  removing: string | null;
  /** Why a removal was refused. */
  error: string | null;
}

export type SharingAction =
  | { type: 'loaded'; shares: Share[]; people: Person[] }
  | { type: 'loadFailed'; message: string }
  | { type: 'shareOpened' }
  | { type: 'changeOpened'; shareId: string }
  | { type: 'dialogClosed' }
  | { type: 'personPicked'; subject: string }
  | { type: 'accessPicked'; access: ShareAccess }
  | { type: 'changesPicked'; changes: ShareChanges }
  | { type: 'expiryPicked'; expiry: Expiry }
  | { type: 'saveSent' }
  | { type: 'saveAnswered'; shares: Share[] | null; error: string | null }
  | { type: 'removeSent'; shareId: string }
  | { type: 'removeAnswered'; shareId: string; error: string | null };

export function init(): SharingState {
  return { shares: null, people: [], loadError: null, dialog: null, removing: null, error: null };
}

const NEW_SHARE: DialogState = {
  editing: null,
  person: '',
  access: 'ask',
  changes: 'ask',
  expiry: 'none',
  saving: false,
  error: null,
};

function inDialog(state: SharingState, change: Partial<DialogState>): SharingState {
  return state.dialog ? { ...state, dialog: { ...state.dialog, ...change } } : state;
}

export function reducer(state: SharingState, action: SharingAction): SharingState {
  switch (action.type) {
    case 'loaded':
      return { ...state, shares: action.shares, people: action.people, loadError: null };
    case 'loadFailed':
      return { ...state, loadError: action.message };
    case 'shareOpened':
      return { ...state, dialog: NEW_SHARE, error: null };
    case 'changeOpened': {
      const share = state.shares?.find((row) => row.id === action.shareId);
      if (!share) return state;
      return {
        ...state,
        error: null,
        dialog: {
          editing: share,
          person: share.granteeSubject,
          access: share.access,
          changes: share.changes,
          expiry: share.expiresAt && !share.expired ? 'keep' : 'none',
          saving: false,
          error: null,
        },
      };
    }
    case 'dialogClosed':
      return state.dialog?.saving ? state : { ...state, dialog: null };
    case 'personPicked':
      return state.dialog?.editing ? state : inDialog(state, { person: action.subject });
    case 'accessPicked':
      return inDialog(state, { access: action.access });
    case 'changesPicked':
      return inDialog(state, { changes: action.changes });
    case 'expiryPicked':
      return inDialog(state, { expiry: action.expiry });
    case 'saveSent':
      return inDialog(state, { saving: true, error: null });
    case 'saveAnswered':
      if (action.error !== null || action.shares === null) {
        return inDialog(state, {
          saving: false,
          error: action.error ?? 'That could not be saved',
        });
      }
      return { ...state, shares: action.shares, dialog: null };
    case 'removeSent':
      return { ...state, removing: action.shareId, error: null };
    case 'removeAnswered':
      if (action.error !== null) return { ...state, removing: null, error: action.error };
      return {
        ...state,
        removing: null,
        shares: (state.shares ?? []).filter((row) => row.id !== action.shareId),
      };
  }
}

/* ───────────────────────── What the screen derives ───────────────────────── */

/** The people the picker offers: everyone the bot is not shared with yet. */
export function pickablePeople(state: SharingState): Person[] {
  const has = new Set((state.shares ?? []).map((row) => row.granteeSubject));
  return state.people.filter((person) => !has.has(person.subject));
}

/** The list, live shares first and lapsed ones under them, each in the order given. */
export function listedShares(state: SharingState): { live: Share[]; lapsed: Share[] } {
  const shares = state.shares ?? [];
  return {
    live: shares.filter((row) => !row.expired),
    lapsed: shares.filter((row) => row.expired),
  };
}

/** The end dates the dialog offers. */
export function expiryChoices(dialog: DialogState): { value: Expiry; label: string }[] {
  const fresh = (['none', '1', '7', '30'] as const).map((value) => ({
    value,
    label: EXPIRY_LABEL[value],
  }));
  return dialog.editing?.expiresAt && !dialog.editing.expired
    ? [{ value: 'keep', label: 'Keep its end date' }, ...fresh]
    : fresh;
}

/** Whether the rule about changes is asked: only of a person who can ask. */
export function asksAboutChanges(dialog: DialogState): boolean {
  return dialog.access === 'ask';
}

export function canSave(dialog: DialogState): boolean {
  return dialog.person !== '' && !dialog.saving;
}

/** The dialog's own words: sharing with someone new, or changing a share. */
export function dialogWords(dialog: DialogState): { title: string; save: string } {
  return dialog.editing
    ? { title: 'Change how it is shared', save: dialog.saving ? 'Saving…' : 'Save' }
    : { title: 'Share this bot', save: dialog.saving ? 'Sharing…' : 'Share' };
}

export interface ShareRequest {
  granteeSubject: string;
  access: ShareAccess;
  changes: ShareChanges;
  expiresAt: string | null;
}

/** What Share or Save sends; `now` is the time of the press, in milliseconds. */
export function requestOf(dialog: DialogState, now: number): ShareRequest {
  const days = Number(dialog.expiry);
  return {
    granteeSubject: dialog.person,
    access: dialog.access,
    changes: dialog.access === 'ask' ? dialog.changes : 'ask',
    expiresAt:
      dialog.expiry === 'keep'
        ? (dialog.editing?.expiresAt ?? null)
        : Number.isFinite(days) && days > 0
          ? new Date(now + days * 86_400_000).toISOString()
          : null,
  };
}
