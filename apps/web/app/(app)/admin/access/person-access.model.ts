/**
 * The "Roles" dialog of a person on the Access page (person-access.tsx):
 * which roles an administrator gives them and which parts of the app
 * they may use. What its switches do, when Save may be pressed and what
 * it sends. The component makes the call; this is tested in
 * person-access.model.test.ts. What the server accepts is
 * app/api/admin/access/[subject]/route.db.test.ts's.
 */

export interface GivenAccess {
  /** The roles an administrator gave the person in Renkei. */
  roles: string[];
  /** The roles the identity provider gives them: shown, and not taken away here. */
  idpRoles: string[];
  /** The parts of the app they may use; null is all of them. */
  areas: string[] | null;
}

export interface AccessState {
  saved: GivenAccess;
  roles: string[];
  everywhere: boolean;
  /** Kept while `everywhere` is on, so switching it off brings the choice back. */
  areas: string[];
  busy: boolean;
  error: string | null;
}

export type AccessAction =
  | { type: 'roleSwitched'; role: string; on: boolean }
  | { type: 'everywhereSwitched'; on: boolean }
  | { type: 'areaSwitched'; area: string; on: boolean }
  | { type: 'sent' }
  | { type: 'saved' }
  | { type: 'failed'; error: string };

export function init(saved: GivenAccess): AccessState {
  return {
    saved,
    roles: saved.roles,
    everywhere: saved.areas === null,
    areas: saved.areas ?? [],
    busy: false,
    error: null,
  };
}

const switched = (list: string[], item: string, on: boolean) =>
  on ? [...list.filter((other) => other !== item), item] : list.filter((other) => other !== item);

export function reducer(state: AccessState, action: AccessAction): AccessState {
  switch (action.type) {
    case 'roleSwitched':
      // A role the identity provider gives stays: it is not Renkei's to take.
      if (state.saved.idpRoles.includes(action.role)) return state;
      return { ...state, roles: switched(state.roles, action.role, action.on), error: null };
    case 'everywhereSwitched':
      return { ...state, everywhere: action.on, error: null };
    case 'areaSwitched':
      return { ...state, areas: switched(state.areas, action.area, action.on), error: null };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'saved':
      return { ...state, busy: false, saved: { ...state.saved, ...requestBody(state) } };
    case 'failed':
      return { ...state, busy: false, error: action.error };
  }
}

/** Whether the person has a role, from either source. */
export function hasRole(state: AccessState, role: string): boolean {
  return state.saved.idpRoles.includes(role) || state.roles.includes(role);
}

/** A role's switch cannot be moved when the identity provider is what gives it. */
export function roleLocked(state: AccessState, role: string): boolean {
  return state.saved.idpRoles.includes(role);
}

/** What Save sends: the roles given here, and the areas, null for all of them. */
export function requestBody(state: AccessState): { roles: string[]; areas: string[] | null } {
  return { roles: state.roles, areas: state.everywhere ? null : state.areas };
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item) => b.includes(item));

/** Save is for a change, and not while one is on its way. */
export function canSave(state: AccessState): boolean {
  if (state.busy) return false;
  const body = requestBody(state);
  const areasSame =
    body.areas === null || state.saved.areas === null
      ? body.areas === state.saved.areas
      : same(body.areas, state.saved.areas);
  return !(same(body.roles, state.saved.roles) && areasSame);
}
