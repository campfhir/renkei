/**
 * The "Access" dialog of a person on the Access page (person-roles.tsx):
 * a checklist of the organization's roles, the permissions given to the
 * person alone, and whether they are from outside the organization. What
 * a person may do is the two added together, so a permission a ticked
 * role already gives shows ticked and is not picked again. What a tick
 * does, when Save may be pressed and what it sends. The component makes
 * the call; this is tested in person-roles.model.test.ts. What the
 * server accepts is app/api/admin/access/[subject]/route.db.test.ts's.
 */

export interface PersonRoles {
  /** The roles the person holds. */
  given: string[];
  /** The permissions given to the person alone, beside their roles'. */
  permissions: string[];
  /** From outside the organization: a fact about them, which grants and refuses nothing. */
  external: boolean;
}

/** A role to tick, with what it gives. */
export interface RoleChoice {
  id: string;
  name: string;
  permissions: string[];
}

export interface PersonRolesState {
  saved: PersonRoles;
  given: string[];
  permissions: string[];
  external: boolean;
  busy: boolean;
  error: string | null;
}

export type PersonRolesAction =
  | { type: 'ticked'; roleId: string; on: boolean }
  | { type: 'permissionsPicked'; permissions: string[] }
  | { type: 'externalTicked'; on: boolean }
  | { type: 'sent' }
  | { type: 'failed'; error: string };

export function init(saved: PersonRoles): PersonRolesState {
  return {
    saved,
    given: saved.given,
    permissions: saved.permissions,
    external: saved.external,
    busy: false,
    error: null,
  };
}

export function reducer(state: PersonRolesState, action: PersonRolesAction): PersonRolesState {
  switch (action.type) {
    case 'ticked': {
      const others = state.given.filter((id) => id !== action.roleId);
      return { ...state, given: action.on ? [...others, action.roleId] : others, error: null };
    }
    case 'permissionsPicked':
      return { ...state, permissions: action.permissions, error: null };
    case 'externalTicked':
      return { ...state, external: action.on, error: null };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'failed':
      return { ...state, busy: false, error: action.error };
  }
}

/** Whether the person holds a role. */
export function holds(state: PersonRolesState, roleId: string): boolean {
  return state.given.includes(roleId);
}

/** What the roles ticked right now give, each once: shown ticked in the permissions below them. */
export function fromRoles(state: PersonRolesState, roles: readonly RoleChoice[]): string[] {
  const held = roles.filter((role) => state.given.includes(role.id));
  return [...new Set(held.flatMap((role) => role.permissions))];
}

/** Someone holding a role with everything has nothing left to be given. */
export const holdsEverything = (state: PersonRolesState, roles: readonly RoleChoice[]): boolean =>
  fromRoles(state, roles).includes('*');

/**
 * What Save sends: the roles, the mark, and the permissions that are the
 * person's own. One a ticked role gives is left out: it would outlive
 * the role without anyone having meant it to.
 */
export function requestBody(
  state: PersonRolesState,
  roles: readonly RoleChoice[]
): { roleIds: string[]; permissions: string[]; external: boolean } {
  const given = fromRoles(state, roles);
  const everything = given.includes('*');
  return {
    roleIds: state.given,
    permissions: everything ? [] : state.permissions.filter((id) => !given.includes(id)),
    external: state.external,
  };
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item) => b.includes(item));

/** Save is for a change, and not while one is on its way. */
export function canSave(state: PersonRolesState): boolean {
  if (state.busy) return false;
  const { given, permissions, external } = state.saved;
  return (
    !same(given, state.given) ||
    !same(permissions, state.permissions) ||
    external !== state.external
  );
}
