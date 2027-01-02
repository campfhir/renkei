/**
 * Organization › Requests (requests.tsx): the asks for more access for
 * someone inside a project or a space, and the three answers: give the
 * permissions to the person, give them a role that holds them, or
 * decline. What an answer sends, which roles would settle an ask, and
 * what an answered or refused ask leaves on the screen. Tested in
 * requests.model.test.ts; what the server accepts is
 * lib/access-requests.db.test.ts's.
 */

export interface Request {
  id: string;
  name: string;
  requestedByName: string;
  kind: 'project' | 'space';
  resourceName: string;
  permissions: string[];
  /** The permissions as a person reads them. */
  asks: string;
  note: string | null;
}

export interface RoleChoice {
  id: string;
  name: string;
  permissions: string[];
}

export interface RequestsState {
  requests: Request[];
  roles: RoleChoice[];
  /** The ask a role is being chosen for, and the role chosen so far. */
  choosing: { id: string; roleId: string } | null;
  busyId: string | null;
  error: string | null;
}

export type RequestsAction =
  | { type: 'roleOpened'; id: string }
  | { type: 'roleChosen'; roleId: string }
  | { type: 'roleClosed' }
  | { type: 'sent'; id: string }
  | { type: 'answered'; id: string }
  | { type: 'failed'; error: string };

export const init = (props: { requests: Request[]; roles: RoleChoice[] }): RequestsState => ({
  requests: props.requests,
  roles: props.roles,
  choosing: null,
  busyId: null,
  error: null,
});

/** The roles that would settle an ask: the ones that hold everything it asks for. */
export function rolesFor(state: RequestsState, id: string): RoleChoice[] {
  const request = state.requests.find((one) => one.id === id);
  if (!request) return [];
  return state.roles.filter(
    (role) =>
      role.permissions.includes('*') ||
      request.permissions.every((permission) => role.permissions.includes(permission))
  );
}

export function reducer(state: RequestsState, action: RequestsAction): RequestsState {
  switch (action.type) {
    case 'roleOpened':
      return {
        ...state,
        error: null,
        choosing: { id: action.id, roleId: rolesFor(state, action.id)[0]?.id ?? '' },
      };
    case 'roleChosen':
      return state.choosing
        ? { ...state, choosing: { ...state.choosing, roleId: action.roleId } }
        : state;
    case 'roleClosed':
      return { ...state, choosing: null };
    case 'sent':
      return { ...state, busyId: action.id, error: null };
    case 'answered':
      return {
        ...state,
        busyId: null,
        choosing: null,
        requests: state.requests.filter((request) => request.id !== action.id),
      };
    case 'failed':
      return { ...state, busyId: null, error: action.error };
  }
}

/** One answer at a time. */
export const canAnswer = (state: RequestsState): boolean => state.busyId === null;

export const canGiveRole = (state: RequestsState): boolean =>
  canAnswer(state) && state.choosing !== null && state.choosing.roleId !== '';

export type AnswerBody =
  { how: 'permissions' } | { how: 'role'; roleId: string } | { how: 'declined' };

/** What Give role sends; null until a role is chosen. */
export function roleBody(state: RequestsState): AnswerBody | null {
  return state.choosing?.roleId ? { how: 'role', roleId: state.choosing.roleId } : null;
}
