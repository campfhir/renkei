/**
 * Teams (teams-screen.tsx): the teams a person is on, the ones they are
 * asked into, and forming a new one; for an administrator, every other
 * team and the wording the organization summarizes a person's teams with. What
 * the screen decides — where an answered invitation goes, when Create and
 * Save are on, what they send, what a refusal leaves — is here, and tested
 * in teams-screen.model.test.ts.
 */

import { recordOrNull } from '@renkei/guards';

export interface TeamRow {
  id: string;
  name: string;
  members: number;
  /** Null: an administrator's view of a team they are not on. */
  role: 'leader' | 'member' | null;
}

export interface InvitationRow {
  id: string;
  name: string;
  members: number;
  invitedBy: string;
}

type Dialog =
  | { kind: 'new'; name: string; busy: boolean; problem: string | null }
  | { kind: 'prompt'; text: string; busy: boolean; problem: string | null };

export interface TeamsState {
  teams: TeamRow[];
  invitations: InvitationRow[];
  others: TeamRow[];
  /** The organization's wording, '' for the built-in one; null for someone who does not set it. */
  prompt: string | null;
  dialog: Dialog | null;
  /** The invitation being answered. */
  answering: string | null;
  problem: string | null;
}

export type TeamsAction =
  | { type: 'newOpened' }
  | { type: 'promptOpened' }
  | { type: 'typed'; text: string }
  | { type: 'dialogSent' }
  | { type: 'dialogFailed'; problem: string }
  | { type: 'dialogClosed' }
  | { type: 'promptStored'; prompt: string }
  | { type: 'answerSent'; teamId: string }
  | { type: 'answered'; teamId: string; accept: boolean }
  | { type: 'answerFailed'; problem: string };

export const TEAM_NAME_MAX = 60;
export const PROMPT_MAX = 4_000;

export function initTeams(input: {
  teams: TeamRow[];
  invitations: InvitationRow[];
  others: TeamRow[];
  prompt: string | null;
}): TeamsState {
  return { ...input, dialog: null, answering: null, problem: null };
}

const byName = (a: TeamRow, b: TeamRow) =>
  a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id);

export function teamsReducer(state: TeamsState, action: TeamsAction): TeamsState {
  switch (action.type) {
    case 'newOpened':
      return { ...state, dialog: { kind: 'new', name: '', busy: false, problem: null } };
    case 'promptOpened':
      if (state.prompt === null) return state;
      return {
        ...state,
        dialog: { kind: 'prompt', text: state.prompt, busy: false, problem: null },
      };
    case 'typed':
      if (!state.dialog) return state;
      return state.dialog.kind === 'new'
        ? { ...state, dialog: { ...state.dialog, name: action.text, problem: null } }
        : { ...state, dialog: { ...state.dialog, text: action.text, problem: null } };
    case 'dialogSent':
      return state.dialog ? { ...state, dialog: { ...state.dialog, busy: true } } : state;
    case 'dialogFailed':
      // The dialog stays open with what was typed, and says why.
      return state.dialog
        ? { ...state, dialog: { ...state.dialog, busy: false, problem: action.problem } }
        : state;
    case 'dialogClosed':
      return { ...state, dialog: null };
    case 'promptStored':
      return { ...state, prompt: action.prompt, dialog: null };
    case 'answerSent':
      return { ...state, answering: action.teamId, problem: null };
    case 'answered': {
      const invitation = state.invitations.find((row) => row.id === action.teamId);
      const invitations = state.invitations.filter((row) => row.id !== action.teamId);
      if (!invitation || !action.accept) return { ...state, invitations, answering: null };
      const joined: TeamRow = {
        id: invitation.id,
        name: invitation.name,
        members: invitation.members + 1,
        role: 'member',
      };
      return {
        ...state,
        invitations,
        answering: null,
        teams: [...state.teams, joined].sort(byName),
        // An administrator who joins a team no longer sees it among the others.
        others: state.others.filter((row) => row.id !== invitation.id),
      };
    }
    case 'answerFailed':
      return { ...state, answering: null, problem: action.problem };
  }
}

export function canCreate(state: TeamsState): boolean {
  const dialog = state.dialog;
  if (dialog?.kind !== 'new' || dialog.busy) return false;
  const name = dialog.name.trim();
  return name.length > 0 && name.length <= TEAM_NAME_MAX;
}

/** What Create POSTs to /api/teams. */
export function createRequest(state: TeamsState): { name: string } {
  return { name: state.dialog?.kind === 'new' ? state.dialog.name.trim() : '' };
}

export function canSavePrompt(state: TeamsState): boolean {
  const dialog = state.dialog;
  if (dialog?.kind !== 'prompt' || dialog.busy) return false;
  return dialog.text.trim() !== (state.prompt ?? '') && dialog.text.length <= PROMPT_MAX;
}

/** What Save PUTs to /api/admin/org-settings: an emptied box goes back to the built-in wording. */
export function promptRequest(state: TeamsState): { teamContextPrompt: string } {
  return { teamContextPrompt: state.dialog?.kind === 'prompt' ? state.dialog.text.trim() : '' };
}

/** "1 member", "4 members". */
export function memberCount(count: number): string {
  return `${count} member${count === 1 ? '' : 's'}`;
}

/** Whether there is nothing at all to list. */
export function nothingYet(state: TeamsState): boolean {
  return state.teams.length === 0 && state.invitations.length === 0 && state.others.length === 0;
}

/** The server's refusal words, or a plain fallback. */
export function refusalWords(body: unknown, fallback = 'That did not work.'): string {
  const message = recordOrNull(body)?.error;
  return typeof message === 'string' ? message : fallback;
}
