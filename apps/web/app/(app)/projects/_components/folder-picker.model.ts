/**
 * Choosing the SharePoint folder a project keeps its files in: find a
 * site by name, open one of its libraries, and walk into folders as far
 * as wanted. Any place from a library down can be chosen — the library's
 * top, or the folder the person is standing in.
 *
 * Each step asks the server for one list (`optionsUrl`). An answer says
 * which list it is for, and one that arrives after the person has moved
 * on is dropped.
 */

import type { FolderOption } from '@/lib/projects/sharepoint';
import type { Call } from './project-screen.model';

export interface PickerState {
  /** What the person typed to find a site. */
  query: string;
  site: FolderOption | null;
  library: FolderOption | null;
  /** The folders walked into, outermost first. */
  trail: FolderOption[];
  options: FolderOption[];
  /** The list being waited for; null when the one shown is current. */
  asking: string | null;
  error: string | null;
}

export type PickerAction =
  | { type: 'typed'; query: string }
  /** A list was asked for. */
  | { type: 'asked'; url: string }
  | { type: 'answered'; url: string; options: FolderOption[] }
  | { type: 'refused'; url: string; error: string }
  /** A site, library or folder in the list was opened. */
  | { type: 'opened'; option: FolderOption }
  /** A crumb was pressed: back to that many steps deep (0 is the sites). */
  | { type: 'backTo'; depth: number };

export const initPicker = (): PickerState => ({
  query: '',
  site: null,
  library: null,
  trail: [],
  options: [],
  asking: null,
  error: null,
});

/** Moving on empties the list: what was there belongs to where the person was. */
const moved = (state: PickerState): PickerState => ({ ...state, options: [], error: null });

export function pickerReducer(state: PickerState, action: PickerAction): PickerState {
  switch (action.type) {
    case 'typed':
      return state.site ? state : { ...state, query: action.query };
    case 'asked':
      return { ...state, asking: action.url, error: null };
    case 'answered':
      return action.url === state.asking
        ? { ...state, asking: null, options: action.options }
        : state;
    case 'refused':
      return action.url === state.asking
        ? { ...state, asking: null, options: [], error: action.error }
        : state;
    case 'opened':
      if (!state.site) return moved({ ...state, site: action.option });
      if (!state.library) return moved({ ...state, library: action.option });
      return moved({ ...state, trail: [...state.trail, action.option] });
    case 'backTo': {
      const depth = Math.max(0, action.depth);
      if (depth >= crumbs(state).length) return state;
      return moved({
        ...state,
        site: depth >= 1 ? state.site : null,
        library: depth >= 2 ? state.library : null,
        trail: state.trail.slice(0, Math.max(0, depth - 2)),
      });
    }
  }
}

/** Where the person is: the site, the library, then each folder. */
export const crumbs = (state: PickerState): FolderOption[] =>
  [state.site, state.library, ...state.trail].filter((step) => step !== null);

/** What the list shows at this step. */
export function listOf(state: PickerState): 'sites' | 'libraries' | 'folders' {
  if (!state.site) return 'sites';
  return state.library ? 'folders' : 'libraries';
}

/** The list this step needs. */
export function optionsUrl(projectId: string, state: PickerState): string {
  const params = new URLSearchParams();
  const folder = state.trail.at(-1);
  if (state.library) {
    params.set('drive', state.library.id);
    if (folder) params.set('folder', folder.id);
  } else if (state.site) params.set('site', state.site.id);
  else if (state.query.trim()) params.set('q', state.query.trim());
  const query = params.toString();
  return `/api/projects/${projectId}/folder/options${query ? `?${query}` : ''}`;
}

/** A folder can be chosen once the person is in a library. */
export const canChoose = (state: PickerState): boolean => state.library !== null;

/** What "Keep files here" sends; null until a library is open. */
export function chooseCall(projectId: string, state: PickerState): Call | null {
  if (!state.library) return null;
  return {
    url: `/api/projects/${projectId}/folder`,
    method: 'PUT',
    body: { driveId: state.library.id, folderId: state.trail.at(-1)?.id ?? null },
  };
}

/** What an empty list says. */
export function emptyLine(state: PickerState): string {
  switch (listOf(state)) {
    case 'sites':
      return state.query.trim() ? 'No site by that name.' : 'No sites to show.';
    case 'libraries':
      return 'This site has no libraries you can open.';
    case 'folders':
      return 'No folders in here.';
  }
}
