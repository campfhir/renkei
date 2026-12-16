/**
 * invariant: a share is one person and two answers. What they can do: "ask"
 * (message the bot and bring it into their chats, without seeing its
 * instructions, what it knows or its owner's tasks) or "manage" (see and
 * change everything, as the owner does). For a person who can ask, what
 * happens when they ask for something that changes data: "deny" (the bot only
 * looks things up for them), "ask" (the change waits for the owner) or
 * "allow" (the bot's own permissions apply, as if the owner had asked).
 * Either way the bot does the work as its owner, on the owner's accounts.
 *
 * why: a person who can manage carries no rule about changes. The request
 * sends the careful one, so making them an asker later starts there. A lapsed
 * share has no end date to keep: changing it shares the bot again.
 */

export type ShareAccess = 'ask' | 'manage';
export type ShareChanges = 'deny' | 'ask' | 'allow';

/** invariant: a row as the server gives it (lib/agents/access-grants.ts). */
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

export interface Person {
  subject: string;
  email: string;
  displayName: string | null;
}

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

export const WORKS_AS_YOU =
  'This bot does the work as you, on your accounts, not as the person who asked.';

/** invariant: 'keep' is only offered when changing a share that has an end date. */
export type Expiry = 'keep' | 'none' | '1' | '7' | '30';

const EXPIRY_LABEL: Record<Exclude<Expiry, 'keep'>, string> = {
  none: 'No end date',
  '1': '1 day',
  '7': '7 days',
  '30': '30 days',
};

/** why: the address tells two people of one name apart. */
export function personLabel(person: { name: string | null; email: string | null }): string {
  if (person.name && person.email) return `${person.name} (${person.email})`;
  return person.name ?? person.email ?? 'Someone';
}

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

export interface DialogState {
  /** invariant: null when sharing with someone new. */
  editing: Share | null;
  person: string;
  access: ShareAccess;
  changes: ShareChanges;
  expiry: Expiry;
  saving: boolean;
  error: string | null;
}

export interface SharingState {
  /** invariant: null until the list has been read. */
  shares: Share[] | null;
  people: Person[];

  loadError: string | null;
  dialog: DialogState | null;
  /** invariant: the id of the share whose removal is out. */
  removing: string | null;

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

export function pickablePeople(state: SharingState): Person[] {
  const has = new Set((state.shares ?? []).map((row) => row.granteeSubject));
  return state.people.filter((person) => !has.has(person.subject));
}

export function listedShares(state: SharingState): { live: Share[]; lapsed: Share[] } {
  const shares = state.shares ?? [];
  return {
    live: shares.filter((row) => !row.expired),
    lapsed: shares.filter((row) => row.expired),
  };
}

export function expiryChoices(dialog: DialogState): { value: Expiry; label: string }[] {
  const fresh = (['none', '1', '7', '30'] as const).map((value) => ({
    value,
    label: EXPIRY_LABEL[value],
  }));
  return dialog.editing?.expiresAt && !dialog.editing.expired
    ? [{ value: 'keep', label: 'Keep its end date' }, ...fresh]
    : fresh;
}

export function asksAboutChanges(dialog: DialogState): boolean {
  return dialog.access === 'ask';
}

export function canSave(dialog: DialogState): boolean {
  return dialog.person !== '' && !dialog.saving;
}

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

/** invariant: `now` is the time of the press, in milliseconds. */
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
