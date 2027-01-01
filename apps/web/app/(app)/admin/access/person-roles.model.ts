/**
 * The "Roles" dialog of a person on the Access page (person-roles.tsx):
 * a checklist of the organization's roles, and whether the person is
 * from outside it. What a tick does, when Save may be pressed and what
 * it sends. The component makes the call; this is tested in
 * person-roles.model.test.ts. What the server accepts is
 * app/api/admin/access/[subject]/route.db.test.ts's.
 */

export interface PersonRoles {
  /** The roles an administrator gave the person. */
  given: string[];
  /** The roles the identity provider gives them: shown ticked, and not taken away here. */
  fromIdp: string[];
  /** From outside the organization: a fact about them, which grants and refuses nothing. */
  external: boolean;
}

export interface PersonRolesState {
  saved: PersonRoles;
  given: string[];
  external: boolean;
  busy: boolean;
  error: string | null;
}

export type PersonRolesAction =
  | { type: 'ticked'; roleId: string; on: boolean }
  | { type: 'externalTicked'; on: boolean }
  | { type: 'sent' }
  | { type: 'failed'; error: string };

export function init(saved: PersonRoles): PersonRolesState {
  return { saved, given: saved.given, external: saved.external, busy: false, error: null };
}

export function reducer(state: PersonRolesState, action: PersonRolesAction): PersonRolesState {
  switch (action.type) {
    case 'ticked': {
      // A role the identity provider gives stays: it is not Renkei's to take.
      if (state.saved.fromIdp.includes(action.roleId)) return state;
      const others = state.given.filter((id) => id !== action.roleId);
      return { ...state, given: action.on ? [...others, action.roleId] : others, error: null };
    }
    case 'externalTicked':
      return { ...state, external: action.on, error: null };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'failed':
      return { ...state, busy: false, error: action.error };
  }
}

/** Whether the person holds a role, from either source. */
export function holds(state: PersonRolesState, roleId: string): boolean {
  return state.saved.fromIdp.includes(roleId) || state.given.includes(roleId);
}

/** A role's box cannot be unticked when the identity provider is what gives it. */
export function locked(state: PersonRolesState, roleId: string): boolean {
  return state.saved.fromIdp.includes(roleId);
}

/** What Save sends: the roles given here, and the mark. */
export function requestBody(state: PersonRolesState): { roleIds: string[]; external: boolean } {
  return { roleIds: state.given, external: state.external };
}

/** Save is for a change, and not while one is on its way. */
export function canSave(state: PersonRolesState): boolean {
  if (state.busy) return false;
  const { given, external } = state.saved;
  const sameRoles =
    given.length === state.given.length && given.every((id) => state.given.includes(id));
  return !sameRoles || external !== state.external;
}
