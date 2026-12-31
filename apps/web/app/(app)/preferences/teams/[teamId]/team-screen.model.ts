/**
 * One team (team-screen.tsx): its people, and its context as markdown.
 * What the screen decides — who can be asked, what a leader may do to each
 * row, what a change leaves on the list, when Save is on and what it
 * sends, what a refusal leaves — is here, and tested in
 * team-screen.model.test.ts. Who may is the server's; this is what is
 * offered.
 */

import { recordOrNull } from '@renkei/guards';
import type { PickablePerson } from '@/lib/person-combobox.model';

export interface TeamMember {
  subject: string;
  name: string;
  email: string | null;
  role: 'leader' | 'member';
  status: 'invited' | 'active';
}

type Dialog =
  | { kind: 'rename'; text: string }
  | { kind: 'context'; text: string }
  | { kind: 'delete' }
  | { kind: 'leave' };

export interface TeamState {
  id: string;
  name: string;
  /** The viewer's subject, and whether they lead (an administrator does, listed or not). */
  me: string;
  canManage: boolean;
  canLeave: boolean;
  members: TeamMember[];
  /** Everyone who could be asked. */
  people: PickablePerson[];
  /** The person chosen to ask, or ''. */
  pick: string;
  /** What they are asked in as. */
  pickRole: 'leader' | 'member';
  context: string;
  contextMax: number;
  dialog: Dialog | null;
  /** What is on its way: an action's name, with the row it is for where it has one. */
  busy: string | null;
  problem: string | null;
  /** The helping chat is being made. */
  opening: boolean;
}

export type TeamAction =
  | { type: 'picked'; subject: string }
  | { type: 'pickRoleChanged'; role: 'leader' | 'member' }
  | { type: 'sent'; what: string }
  | { type: 'failed'; problem: string }
  | { type: 'invited'; person: PickablePerson; role: 'leader' | 'member' }
  | { type: 'roleChanged'; subject: string; role: 'leader' | 'member' }
  | { type: 'removed'; subject: string }
  | { type: 'dialogOpened'; kind: Dialog['kind'] }
  | { type: 'dialogTyped'; text: string }
  | { type: 'dialogClosed' }
  | { type: 'renamed'; name: string }
  | { type: 'contextStored'; markdown: string }
  | { type: 'chatAsked' }
  | { type: 'chatFailed' };

export const TEAM_NAME_MAX = 60;

export function initTeam(input: {
  id: string;
  name: string;
  me: string;
  canManage: boolean;
  canLeave: boolean;
  members: TeamMember[];
  people: PickablePerson[];
  context: string;
  contextMax: number;
}): TeamState {
  return {
    ...input,
    pick: '',
    pickRole: 'member',
    dialog: null,
    busy: null,
    problem: null,
    opening: false,
  };
}

/** Leaders first, then by name: the order the server lists in, kept as rows change. */
const inOrder = (members: TeamMember[]) =>
  [...members].sort(
    (a, b) =>
      Number(b.role === 'leader') - Number(a.role === 'leader') ||
      a.name.toLowerCase().localeCompare(b.name.toLowerCase()) ||
      a.subject.localeCompare(b.subject)
  );

export function teamReducer(state: TeamState, action: TeamAction): TeamState {
  switch (action.type) {
    case 'picked':
      return { ...state, pick: action.subject, problem: null };
    case 'pickRoleChanged':
      return { ...state, pickRole: action.role };
    case 'sent':
      return { ...state, busy: action.what, problem: null };
    case 'failed':
      // What was typed or chosen stays; only the wait ends.
      return { ...state, busy: null, problem: action.problem };
    case 'invited':
      return {
        ...state,
        busy: null,
        pick: '',
        // The next person is asked in as a member unless said again.
        pickRole: 'member',
        members: inOrder([
          ...state.members.filter((row) => row.subject !== action.person.subject),
          {
            subject: action.person.subject,
            name: action.person.displayName || action.person.email || action.person.subject,
            email: action.person.email ?? null,
            role: action.role,
            status: 'invited',
          },
        ]),
      };
    case 'roleChanged':
      return {
        ...state,
        busy: null,
        members: inOrder(
          state.members.map((row) =>
            row.subject === action.subject ? { ...row, role: action.role } : row
          )
        ),
      };
    case 'removed':
      return {
        ...state,
        busy: null,
        members: state.members.filter((row) => row.subject !== action.subject),
      };
    case 'dialogOpened':
      if (action.kind === 'rename') {
        return { ...state, problem: null, dialog: { kind: 'rename', text: state.name } };
      }
      if (action.kind === 'context') {
        return { ...state, problem: null, dialog: { kind: 'context', text: state.context } };
      }
      return { ...state, problem: null, dialog: { kind: action.kind } };
    case 'dialogTyped':
      return state.dialog?.kind === 'rename' || state.dialog?.kind === 'context'
        ? { ...state, problem: null, dialog: { ...state.dialog, text: action.text } }
        : state;
    case 'dialogClosed':
      return { ...state, dialog: null, problem: null };
    case 'renamed':
      return { ...state, busy: null, name: action.name, dialog: null };
    case 'contextStored':
      return { ...state, busy: null, context: action.markdown, dialog: null };
    case 'chatAsked':
      return { ...state, opening: true, problem: null };
    case 'chatFailed':
      return { ...state, opening: false, problem: 'The chat could not be started.' };
  }
}

/** The people the picker offers: everyone not on the team and not already asked. */
export function pickable(state: TeamState): PickablePerson[] {
  const here = new Set(state.members.map((row) => row.subject));
  return state.people.filter((person) => !here.has(person.subject));
}

export function canInvite(state: TeamState): boolean {
  return state.canManage && state.pick !== '' && state.busy === null;
}

/** What Invite POSTs to /api/teams/<id>/members. */
export function inviteRequest(state: TeamState): {
  subject: string;
  role: 'leader' | 'member';
} {
  return { subject: state.pick, role: state.pickRole };
}

export type RowAction = 'lead' | 'unlead' | 'remove' | 'withdraw';

/**
 * What a leader may do to a row. The only leader is neither made a member
 * nor taken off: a team keeps one. Their own row is left by Leave, not
 * removed here.
 */
export function rowActions(state: TeamState, member: TeamMember): RowAction[] {
  if (!state.canManage) return [];
  if (member.status === 'invited') return ['withdraw'];
  const leaders = state.members.filter((row) => row.status === 'active' && row.role === 'leader');
  const onlyLeader = member.role === 'leader' && leaders.length === 1;
  const actions: RowAction[] = [];
  if (member.role === 'member') actions.push('lead');
  else if (!onlyLeader) actions.push('unlead');
  if (!onlyLeader && member.subject !== state.me) actions.push('remove');
  return actions;
}

export const ROW_ACTION_LABEL: Record<RowAction, string> = {
  lead: 'Make leader',
  unlead: 'Make member',
  remove: 'Remove',
  withdraw: 'Cancel',
};

export function canRename(state: TeamState): boolean {
  if (state.dialog?.kind !== 'rename' || state.busy !== null) return false;
  const name = state.dialog.text.trim();
  return name.length > 0 && name.length <= TEAM_NAME_MAX && name !== state.name;
}

/** What Rename PATCHes to /api/teams/<id>. */
export function renameRequest(state: TeamState): { name: string } {
  return { name: state.dialog?.kind === 'rename' ? state.dialog.text.trim() : state.name };
}

/** A leader saves a context that differs from the kept one and fits. */
export function canSaveContext(state: TeamState): boolean {
  if (!state.canManage || state.dialog?.kind !== 'context' || state.busy !== null) return false;
  const text = state.dialog.text;
  return text.trim() !== state.context.trim() && text.length <= state.contextMax;
}

/** What Save PUTs to /api/teams/<id>/context. */
export function contextRequest(state: TeamState): { markdown: string } {
  return { markdown: state.dialog?.kind === 'context' ? state.dialog.text : state.context };
}

/** The count under the box: how much is written of what fits, and whether it is over. */
export function roomLeft(state: TeamState): { label: string; over: boolean } {
  const length = state.dialog?.kind === 'context' ? state.dialog.text.length : state.context.length;
  return {
    label: `${length.toLocaleString('en-US')} / ${state.contextMax.toLocaleString('en-US')}`,
    over: length > state.contextMax,
  };
}

/** What the helping chat's box opens with, for the leader to send. */
export function chatOpener(state: TeamState): string {
  return state.context.trim()
    ? `Help me update the context of my team “${state.name}”. Read what it says now, ask me what has changed with a short form, then save the result.`
    : `Help me write the context of my team “${state.name}”. Ask me what you need with a short form, then save the result.`;
}

/** The server's refusal words, or a plain fallback. */
export function refusalWords(body: unknown, fallback = 'That did not work.'): string {
  const message = recordOrNull(body)?.error;
  return typeof message === 'string' ? message : fallback;
}
