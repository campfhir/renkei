/**
 * Organization › Roles (roles.tsx): the list of roles, and the dialog a
 * role is made or changed in — its name and a checklist of permissions.
 * What a tick does, when Save may be pressed, what it sends, and what a
 * save, a refusal and a removal leave on the page. The component makes
 * the calls; this is tested in roles.model.test.ts. What the server
 * accepts is app/api/admin/roles/route.db.test.ts's.
 */

export interface ListedRole {
  id: string;
  name: string;
  /** Permission ids; `*` is every one. */
  permissions: string[];
  /** `administrator` or `user` for the two built-in roles, else null. */
  builtin: string | null;
  /** How many people hold it. */
  holders: number;
}

/** The role being made (`id` null) or changed. */
export interface RoleDraft {
  id: string | null;
  name: string;
  permissions: string[];
  busy: boolean;
  error: string | null;
}

export interface RolesState {
  roles: ListedRole[];
  draft: RoleDraft | null;
}

export type RolesAction =
  | { type: 'newOpened' }
  | { type: 'opened'; id: string }
  | { type: 'closed' }
  | { type: 'nameChanged'; name: string }
  | { type: 'ticked'; permission: string; on: boolean }
  | { type: 'sent' }
  | { type: 'saved'; role: Omit<ListedRole, 'holders'> }
  | { type: 'removed'; id: string }
  | { type: 'failed'; error: string };

export function init(roles: ListedRole[]): RolesState {
  return { roles, draft: null };
}

const drafted = (state: RolesState, change: Partial<RoleDraft>): RolesState =>
  state.draft ? { ...state, draft: { ...state.draft, ...change } } : state;

/** The built-in roles first, as the server lists them, then by name. */
function inOrder(roles: ListedRole[]): ListedRole[] {
  const rank = (role: ListedRole) => (role.builtin ? 0 : 1);
  return [...roles].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.builtin ?? '').localeCompare(b.builtin ?? '') ||
      a.name.localeCompare(b.name)
  );
}

export function reducer(state: RolesState, action: RolesAction): RolesState {
  switch (action.type) {
    case 'newOpened':
      return {
        ...state,
        draft: { id: null, name: '', permissions: [], busy: false, error: null },
      };
    case 'opened': {
      const role = state.roles.find((listed) => listed.id === action.id);
      // Administrator holds everything, always: there is nothing to edit.
      if (!role || holdsEverything(role)) return state;
      const { id, name, permissions } = role;
      return { ...state, draft: { id, name, permissions, busy: false, error: null } };
    }
    case 'closed':
      return { ...state, draft: null };
    case 'nameChanged':
      return drafted(state, { name: action.name, error: null });
    case 'ticked': {
      if (!state.draft) return state;
      const others = state.draft.permissions.filter((held) => held !== action.permission);
      return drafted(state, {
        permissions: action.on ? [...others, action.permission] : others,
        error: null,
      });
    }
    case 'sent':
      return drafted(state, { busy: true, error: null });
    case 'saved': {
      const before = state.roles.find((listed) => listed.id === action.role.id);
      const role = { ...action.role, holders: before?.holders ?? 0 };
      const others = state.roles.filter((listed) => listed.id !== role.id);
      return { roles: inOrder([...others, role]), draft: null };
    }
    case 'removed':
      return { roles: state.roles.filter((listed) => listed.id !== action.id), draft: null };
    case 'failed':
      return drafted(state, { busy: false, error: action.error });
  }
}

/** Whether a role holds every permission there is: Administrator. */
export function holdsEverything(role: Pick<ListedRole, 'permissions'>): boolean {
  return role.permissions.includes('*');
}

/** What Save sends. */
export function requestBody(draft: RoleDraft): { name: string; permissions: string[] } {
  return { name: draft.name.trim(), permissions: draft.permissions };
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item) => b.includes(item));

/** Save is for a role with a name, that differs from what is stored, and not while one is on its way. */
export function canSave(state: RolesState): boolean {
  const { draft } = state;
  if (!draft || draft.busy || draft.name.trim() === '') return false;
  const stored = state.roles.find((role) => role.id === draft.id);
  if (!stored) return true;
  return draft.name.trim() !== stored.name || !same(draft.permissions, stored.permissions);
}

/** A role someone made can be removed; the two built-in ones stay. */
export function canRemove(state: RolesState): boolean {
  const { draft } = state;
  if (!draft || draft.busy || draft.id === null) return false;
  return state.roles.find((role) => role.id === draft.id)?.builtin === null;
}
