/**
 * A team's name in its page's header (team-name.tsx): shown, and edited
 * in place. A new team's page opens with the box already there and
 * nothing kept yet: the team exists once its name is saved. Renaming is
 * the same box over the name it has. When Save is on, what it sends and
 * what a refusal leaves is here, and tested in team-name.model.test.ts.
 */

export const TEAM_NAME_MAX = 60;

export interface TeamNameState {
  /** The name as kept; '' for a team not made yet. */
  saved: string;
  text: string;
  editing: boolean;
  busy: boolean;
  problem: string | null;
}

export type TeamNameAction =
  | { type: 'opened' }
  | { type: 'typed'; text: string }
  | { type: 'cancelled' }
  | { type: 'sent' }
  | { type: 'stored'; name: string }
  | { type: 'failed'; problem: string };

/** A team with no name yet opens in the box. */
export function initTeamName(saved: string): TeamNameState {
  return { saved, text: saved, editing: saved === '', busy: false, problem: null };
}

export function teamNameReducer(state: TeamNameState, action: TeamNameAction): TeamNameState {
  switch (action.type) {
    case 'opened':
      return { ...state, editing: true, text: state.saved, problem: null };
    case 'typed':
      return { ...state, text: action.text, problem: null };
    case 'cancelled':
      // A team not made yet has no name to go back to: the box stays.
      return { ...state, editing: state.saved === '', text: state.saved, problem: null };
    case 'sent':
      return { ...state, busy: true, problem: null };
    case 'stored':
      return { saved: action.name, text: action.name, editing: false, busy: false, problem: null };
    case 'failed':
      // The box stays open with what was typed, and says why.
      return { ...state, busy: false, problem: action.problem };
  }
}

/** Whether this is a team being made rather than one being renamed. */
export function isNew(state: TeamNameState): boolean {
  return state.saved === '';
}

export function canSave(state: TeamNameState): boolean {
  const name = state.text.trim();
  return !state.busy && name.length > 0 && name.length <= TEAM_NAME_MAX && name !== state.saved;
}

/** What Save sends: POST /api/teams for a new team, PATCH /api/teams/<id> for a rename. */
export function nameRequest(state: TeamNameState): { name: string } {
  return { name: state.text.trim() };
}
