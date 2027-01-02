/**
 * The sharing dialog (share-modal.tsx) for chats, spaces, prompt
 * libraries and artifacts: who has access as last loaded, the person
 * being added (picked in components/person-combobox.tsx), the role and
 * the expiry, and what is in flight.
 *
 * The dialog makes the calls and dispatches what the person did and what
 * the server answered; what it decides from that — which role a share carries, what Share sends, what a share or a
 * removal leaves on screen — is here, and tested in
 * share-modal.model.test.ts. The person search is shared with the
 * hand-over picker in artifact-dialogs.tsx.
 */

import type { GrantRole, GrantView, ResourceKind } from '@/lib/chat/access';

export interface Person {
  subject: string;
  email: string;
  displayName: string | null;
}

/** How a person is named: their display name, else their email. */
export const personName = (person: Person): string => person.displayName ?? person.email;

export interface ShareState {
  /** null until the first load answers. */
  grants: GrantView[] | null;
  people: Person[];
  chosen: Person | null;
  role: GrantRole;
  /** The day it ends, as a date field holds it; empty for no expiry. */
  expiresOn: string;
  /** The time that day it ends; empty for the end of the day. */
  expiresTime: string;
  busy: boolean;
  error: string | null;
  /**
   * Whom a refused share may be asked of an administrator for: set when
   * the person's permissions in the organization stop short of the role
   * (lib/chat/space-ceiling.ts), until something else is chosen.
   */
  askable: { subject: string; role: GrantRole } | null;
  /** Said once such an ask is on its way. */
  notice: string | null;
}

/** Said once an ask for more access is on its way. */
export const ASKED = 'An administrator has been asked.';

export type ShareAction =
  | { type: 'grantsLoaded'; grants: GrantView[] }
  | { type: 'loadFailed'; error: string }
  | { type: 'peopleLoaded'; people: Person[] }
  | { type: 'chosen'; subject: string }
  | { type: 'roleChanged'; role: GrantRole }
  | { type: 'expiryDayChanged'; expiresOn: string }
  | { type: 'expiryTimeChanged'; expiresTime: string }
  /** A share or a removal went out. */
  | { type: 'sent'; clearsError: boolean }
  | { type: 'shared' }
  | { type: 'revoked'; error: string | null }
  /** `ceiling`: it was refused for what the person may hold, which an administrator can lift. */
  | { type: 'failed'; error: string; ceiling?: boolean }
  | { type: 'asked' };

export const initialShare: ShareState = {
  grants: null,
  people: [],
  chosen: null,
  role: 'viewer',
  expiresOn: '',
  expiresTime: '',
  busy: false,
  error: null,
  askable: null,
  notice: null,
};

export function shareReducer(state: ShareState, action: ShareAction): ShareState {
  switch (action.type) {
    case 'grantsLoaded':
      return { ...state, grants: action.grants };
    case 'loadFailed':
      return { ...state, error: action.error };
    case 'peopleLoaded':
      return { ...state, people: action.people };
    case 'chosen':
      return {
        ...state,
        chosen: state.people.find((person) => person.subject === action.subject) ?? null,
        askable: null,
      };
    case 'roleChanged':
      return { ...state, role: action.role, askable: null };
    case 'expiryDayChanged':
      // A time says nothing without its day.
      return {
        ...state,
        expiresOn: action.expiresOn,
        expiresTime: action.expiresOn ? state.expiresTime : '',
      };
    case 'expiryTimeChanged':
      return { ...state, expiresTime: action.expiresTime };
    case 'sent':
      return {
        ...state,
        busy: true,
        error: action.clearsError ? null : state.error,
        notice: null,
      };
    case 'shared':
      // Ready for the next person.
      return { ...state, busy: false, chosen: null, expiresOn: '', expiresTime: '' };
    case 'revoked':
      return { ...state, busy: false, error: action.error ?? state.error };
    case 'failed':
      return {
        ...state,
        busy: false,
        error: action.error,
        askable:
          action.ceiling && state.chosen
            ? { subject: state.chosen.subject, role: state.role }
            : null,
      };
    case 'asked':
      return {
        ...state,
        busy: false,
        error: null,
        askable: null,
        notice: ASKED,
        chosen: null,
      };
  }
}

/** Chats and artifacts are shared to read or use, never to edit: no role to choose. */
export function hasRoles(kind: ResourceKind): boolean {
  return kind !== 'chat' && kind !== 'artifact';
}

/** Share is on once a person is chosen, while nothing is in flight. */
export function canShare(state: ShareState): boolean {
  return state.chosen !== null && !state.busy;
}

/** What Share sends, or null with nobody chosen. The expiry is read in the viewer's own time zone. */
export function grantRequest(
  kind: ResourceKind,
  state: ShareState
): { granteeSubject: string; role: GrantRole; expiresAt: string | null } | null {
  if (!state.chosen) return null;
  return {
    granteeSubject: state.chosen.subject,
    role: hasRoles(kind) ? state.role : 'viewer',
    expiresAt: state.expiresOn
      ? new Date(`${state.expiresOn}T${state.expiresTime || '23:59'}`).toISOString()
      : null,
  };
}

/** What a share lets its person do, as the list says it. */
export function grantAbility(kind: ResourceKind, grant: Pick<GrantView, 'role'>): string {
  return grant.role === 'editor' ? 'edit' : kind === 'artifact' ? 'use' : 'view';
}

/** Who a share is with, as the list names them. */
export function granteeName(grant: GrantView): string {
  return grant.granteeName ?? grant.granteeEmail ?? grant.granteeSubject;
}

/** The line at the top of the dialog: what sharing this kind of thing means. */
export function shareIntro(kind: ResourceKind): string {
  return kind === 'chat'
    ? 'People you share with can read this chat and watch it live. Only you can continue it.'
    : kind === 'artifact'
      ? 'Artifacts aren’t secret: anyone in a space or chat this file is used in can already read it. Sharing lets a person use it in spaces of their own — attach it, read it, copy it — never change it.'
      : 'Only the people you add here can open this; its content is keyed to them.';
}
