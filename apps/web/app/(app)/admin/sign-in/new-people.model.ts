/**
 * "New people" on Organization › Sign-in (new-people.tsx): the roles
 * someone is given the first time they sign in, by the way they came in.
 * The organization's own sign-in usually gives the staff's role; the
 * other ways give less, or nothing, until someone looks at who arrived.
 * What Save sends and when it may be pressed; tested in
 * new-people.model.test.ts.
 */

/** A way to sign in: the organization's own, a provider beside it, a password. */
export interface Way {
  id: string;
  label: string;
}

export interface RoleChoice {
  id: string;
  name: string;
}

export interface NewPeopleState {
  ways: Way[];
  roles: RoleChoice[];
  /** What is stored: each way's role ids. */
  saved: Record<string, string[]>;
  draft: Record<string, string[]>;
  busy: boolean;
  error: string | null;
}

export type NewPeopleAction =
  | { type: 'rolesChosen'; way: string; roleIds: string[] }
  | { type: 'sent' }
  | { type: 'saved' }
  | { type: 'failed'; error: string };

/** A way's roles that still exist, in the roles' own order: a removed role is not shown or sent. */
const known = (roleIds: readonly string[] | undefined, roles: readonly RoleChoice[]): string[] =>
  roles.filter((role) => roleIds?.includes(role.id)).map((role) => role.id);

export function init(props: {
  ways: Way[];
  roles: RoleChoice[];
  defaults: Record<string, string[]>;
}): NewPeopleState {
  const saved = Object.fromEntries(
    props.ways.map((way) => [way.id, known(props.defaults[way.id], props.roles)])
  );
  return { ways: props.ways, roles: props.roles, saved, draft: saved, busy: false, error: null };
}

export function reducer(state: NewPeopleState, action: NewPeopleAction): NewPeopleState {
  switch (action.type) {
    case 'rolesChosen':
      return {
        ...state,
        error: null,
        draft: { ...state.draft, [action.way]: known(action.roleIds, state.roles) },
      };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'saved':
      return { ...state, busy: false, saved: state.draft };
    case 'failed':
      return { ...state, busy: false, error: action.error };
  }
}

export const rolesOf = (state: NewPeopleState, way: string): string[] => state.draft[way] ?? [];

export function changed(state: NewPeopleState): boolean {
  return state.ways.some(
    (way) => rolesOf(state, way.id).join() !== (state.saved[way.id] ?? []).join()
  );
}

export const canSave = (state: NewPeopleState): boolean => !state.busy && changed(state);

/** What Save sends: every way shown, a way that gives nothing included. */
export function saveBody(state: NewPeopleState): { defaults: Record<string, string[]> } {
  return {
    defaults: Object.fromEntries(state.ways.map((way) => [way.id, rolesOf(state, way.id)])),
  };
}
