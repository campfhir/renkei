/**
 * Who one of the organization's bots is open to, as an admin sets it on
 * the bot's page (open-to-tab.tsx): the people named and the roles
 * named, and nobody else. Both empty is nobody but the admins.
 *
 * The list is edited in place and sent whole with Save
 * (PUT /api/agents/<id>/audience); what the server kept comes back and
 * becomes what the page compares against.
 */

/** People by subject and roles by id. */
export interface Audience {
  subjects: string[];
  roleIds: string[];
}

/** A person of the organization, for the picker and for naming who is on the list. */
export interface Person {
  subject: string;
  email: string;
  displayName: string | null;
}

export interface OpenToState {
  /** What the page shows, edits included. */
  subjects: string[];
  roleIds: string[];
  /** What the server last said it holds. */
  saved: Audience;
  saving: boolean;
  /** Why the last save was refused, until the next edit or save. */
  error: string | null;
  /** True from a save going through until the next edit: the page says so. */
  justSaved: boolean;
}

export type OpenToAction =
  | { type: 'peoplePicked'; subjects: string[] }
  | { type: 'rolesPicked'; roleIds: string[] }
  | { type: 'saveStarted' }
  | { type: 'saved'; audience: Audience }
  | { type: 'saveFailed'; message: string };

export function initOpenTo(audience: Audience): OpenToState {
  return {
    subjects: audience.subjects,
    roleIds: audience.roleIds,
    saved: audience,
    saving: false,
    error: null,
    justSaved: false,
  };
}

export function openToReducer(state: OpenToState, action: OpenToAction): OpenToState {
  switch (action.type) {
    case 'peoplePicked':
      return { ...state, subjects: action.subjects, error: null, justSaved: false };
    case 'rolesPicked':
      return { ...state, roleIds: action.roleIds, error: null, justSaved: false };
    case 'saveStarted':
      return { ...state, saving: true, error: null, justSaved: false };
    case 'saved':
      return {
        ...state,
        subjects: action.audience.subjects,
        roleIds: action.audience.roleIds,
        saved: action.audience,
        saving: false,
        justSaved: true,
      };
    case 'saveFailed':
      // What was typed stays: a refusal is no reason to pick everyone again.
      return { ...state, saving: false, error: action.message };
  }
}

/** The same names, in any order. */
function sameNames(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((name) => right.includes(name));
}

/** Whether the page shows something the server does not hold yet. */
export function isChanged(state: OpenToState): boolean {
  return (
    !sameNames(state.subjects, state.saved.subjects) ||
    !sameNames(state.roleIds, state.saved.roleIds)
  );
}

/** Save is on while there is a change to send and none is on its way. */
export function canSave(state: OpenToState): boolean {
  return isChanged(state) && !state.saving;
}

/** What Save sends. */
export function saveRequestOf(
  agentId: string,
  state: OpenToState
): { url: string; body: Audience } {
  return {
    url: `/api/agents/${agentId}/audience`,
    body: { subjects: state.subjects, roleIds: state.roleIds },
  };
}

export function personLabel(person: Person): string {
  return person.displayName ?? person.email;
}

/** The sentence under the heading: who can ask the bot as the server holds it. */
export function openToLine(state: OpenToState): string {
  const people = state.saved.subjects.length;
  const roles = state.saved.roleIds.length;
  if (people + roles === 0) return 'Nobody yet: only admins can ask it.';
  const parts = [
    ...(people > 0 ? [`${people} ${people === 1 ? 'person' : 'people'}`] : []),
    ...(roles > 0 ? [`everyone with ${roles === 1 ? 'one role' : `one of ${roles} roles`}`] : []),
  ];
  return `Open to ${parts.join(' and ')}.`;
}
