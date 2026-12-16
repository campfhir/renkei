/**
 * invariant: one of the organization's bots is open to the people named and the
 * groups named, and nobody else. Both lists empty means nobody but the admins.
 */

/** invariant: people are listed by subject, groups by name. */
export interface Audience {
  subjects: string[];
  groups: string[];
}

export interface Person {
  subject: string;
  email: string;
  displayName: string | null;
}

export interface OpenToState {
  subjects: string[];
  groups: string[];

  saved: Audience;
  saving: boolean;
  /**
   * invariant: holds why the last save was refused, until the next edit or
   * save.
   */
  error: string | null;
  /** invariant: true from a save going through until the next edit. */
  justSaved: boolean;
}

export type OpenToAction =
  | { type: 'peoplePicked'; subjects: string[] }
  | { type: 'groupsPicked'; groups: string[] }
  | { type: 'saveStarted' }
  | { type: 'saved'; audience: Audience }
  | { type: 'saveFailed'; message: string };

export function initOpenTo(audience: Audience): OpenToState {
  return {
    subjects: audience.subjects,
    groups: audience.groups,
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
    case 'groupsPicked':
      return { ...state, groups: action.groups, error: null, justSaved: false };
    case 'saveStarted':
      return { ...state, saving: true, error: null, justSaved: false };
    case 'saved':
      return {
        ...state,
        subjects: action.audience.subjects,
        groups: action.audience.groups,
        saved: action.audience,
        saving: false,
        justSaved: true,
      };
    case 'saveFailed':
      // why: what was typed stays. A refusal is no reason to pick everyone
      // again.
      return { ...state, saving: false, error: action.message };
  }
}

function sameNames(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((name) => right.includes(name));
}

export function isChanged(state: OpenToState): boolean {
  return (
    !sameNames(state.subjects, state.saved.subjects) || !sameNames(state.groups, state.saved.groups)
  );
}

export function canSave(state: OpenToState): boolean {
  return isChanged(state) && !state.saving;
}

export function saveRequestOf(
  agentId: string,
  state: OpenToState
): { url: string; body: Audience } {
  return {
    url: `/api/agents/${agentId}/audience`,
    body: { subjects: state.subjects, groups: state.groups },
  };
}

export function personLabel(person: Person): string {
  return person.displayName ?? person.email;
}

export function openToLine(state: OpenToState): string {
  const people = state.saved.subjects.length;
  const groups = state.saved.groups.length;
  if (people + groups === 0) return 'Nobody yet: only admins can ask it.';
  const parts = [
    ...(people > 0 ? [`${people} ${people === 1 ? 'person' : 'people'}`] : []),
    ...(groups > 0 ? [`everyone in ${groups} ${groups === 1 ? 'group' : 'groups'}`] : []),
  ];
  return `Open to ${parts.join(' and ')}.`;
}
