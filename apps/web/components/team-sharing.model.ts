/**
 * Sharing with a team (team-sharing.tsx): the part of a sharing dialog
 * that shares a thing with a whole team instead of person by person. Which
 * teams are offered, when Share is on, what it sends, and what the list
 * shows after — here, and tested in team-sharing.model.test.ts.
 */

import { recordOrNull } from '@renkei/guards';

export type TeamShareKind = 'agent' | 'chat' | 'space' | 'prompt_library' | 'artifact';

export interface TeamChoice {
  id: string;
  name: string;
  members: number;
}

export interface SharedTeam {
  teamId: string;
  teamName: string;
  members: number;
  access: string;
}

export interface TeamSharingState {
  /** Null while loading. */
  shares: SharedTeam[] | null;
  teams: TeamChoice[];
  /** The team chosen to share with, or ''. */
  chosen: string;
  role: 'viewer' | 'editor';
  busy: boolean;
  problem: string | null;
}

export type TeamSharingAction =
  | { type: 'loaded'; shares: SharedTeam[]; teams: TeamChoice[] }
  | { type: 'chosen'; teamId: string }
  | { type: 'roleChanged'; role: 'viewer' | 'editor' }
  | { type: 'sent' }
  | { type: 'failed'; problem: string };

export const initialTeamSharing: TeamSharingState = {
  shares: null,
  teams: [],
  chosen: '',
  role: 'viewer',
  busy: false,
  problem: null,
};

export function teamSharingReducer(
  state: TeamSharingState,
  action: TeamSharingAction
): TeamSharingState {
  switch (action.type) {
    case 'loaded':
      // A reload after a change: the choice is spent, the wait over.
      return { ...state, shares: action.shares, teams: action.teams, chosen: '', busy: false };
    case 'chosen':
      return { ...state, chosen: action.teamId, problem: null };
    case 'roleChanged':
      return { ...state, role: action.role };
    case 'sent':
      return { ...state, busy: true, problem: null };
    case 'failed':
      return { ...state, busy: false, problem: action.problem };
  }
}

/** A space and a prompt library are shared to view or to edit; anything else has one way. */
export function hasRoles(kind: TeamShareKind): boolean {
  return kind === 'space' || kind === 'prompt_library';
}

/** The teams still to share with: the person's teams, less the ones that have it. */
export function offeredTeams(state: TeamSharingState): TeamChoice[] {
  const has = new Set((state.shares ?? []).map((share) => share.teamId));
  return state.teams.filter((team) => !has.has(team.id));
}

/** Nothing to show at all: someone on no team shares with people, as before. */
export function hidden(state: TeamSharingState): boolean {
  return state.shares !== null && state.shares.length === 0 && state.teams.length === 0;
}

export function canShare(state: TeamSharingState): boolean {
  return state.chosen !== '' && !state.busy;
}

/** What Share POSTs to /api/teams/<team>/shares. A bot's terms are the careful ones, set by the server. */
export function shareRequest(
  kind: TeamShareKind,
  resourceId: string,
  state: TeamSharingState
): { kind: TeamShareKind; resourceId: string; access?: 'viewer' | 'editor' } {
  return {
    kind,
    resourceId,
    ...(kind === 'agent' ? {} : { access: hasRoles(kind) ? state.role : 'viewer' }),
  };
}

/** What a team was given, in a few words. */
export function shareAbility(kind: TeamShareKind, share: SharedTeam): string {
  const people = `${share.members} ${share.members === 1 ? 'person' : 'people'}`;
  if (kind === 'agent')
    return `${people} · ${share.access === 'manage' ? 'can manage' : 'can ask'}`;
  if (!hasRoles(kind)) return people;
  return `${people} · ${share.access === 'editor' ? 'can edit' : 'can view'}`;
}

/** The server's refusal words, or a plain fallback. */
export function refusalWords(body: unknown): string {
  const message = recordOrNull(body)?.error;
  return typeof message === 'string' ? message : 'That did not work.';
}

/** The list and the choices out of a GET /api/teams/shares answer. */
export function loadedFrom(body: unknown): { shares: SharedTeam[]; teams: TeamChoice[] } {
  const record = recordOrNull(body);
  const rows = (value: unknown) => (Array.isArray(value) ? value.map(recordOrNull) : []);
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  const count = (value: unknown) => (typeof value === 'number' ? value : 0);
  return {
    shares: rows(record?.shares).flatMap((row) =>
      row
        ? [
            {
              teamId: text(row.teamId),
              teamName: text(row.teamName),
              members: count(row.members),
              access: text(row.access),
            },
          ]
        : []
    ),
    teams: rows(record?.teams).flatMap((row) =>
      row ? [{ id: text(row.id), name: text(row.name), members: count(row.members) }] : []
    ),
  };
}
