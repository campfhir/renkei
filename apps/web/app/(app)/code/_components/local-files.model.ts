/**
 * A local code project's Files tab (local-files.tsx): the folder on the
 * person's own machine as a tree, one file open to read and edit, and
 * saving it back there.
 *
 * The component reads folders and files, sends saves and listens to the
 * project's files watch; everything decided from what it has — which
 * rows the tree shows, whether Save is on, what the status line says, a
 * save refused because the file changed on the machine, a change heard
 * while the person is editing — is here, and tested in
 * local-files.model.test.ts.
 */

export interface Entry {
  name: string;
  kind: 'file' | 'dir' | 'link' | 'other';
  size: number;
}

/** The machine as the files watch says: its folder, and whether its CLI is on the line. */
export interface Machine {
  label: string;
  root: string;
  connected: boolean;
}

export type Listing =
  { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; entries: Entry[] };

/** What a read of a file brought back. */
export interface FileRead {
  content: string;
  sha256: string;
  size: number;
  binary: boolean;
  tooLarge: boolean;
}

export type OpenFile =
  | { path: string; state: 'loading' }
  | { path: string; state: 'error'; message: string }
  | {
      path: string;
      state: 'ready';
      /** The text as the machine has it, as last read or saved. */
      saved: string;
      /** The text in the editor. */
      draft: string;
      /** The checksum of `saved`: what a save says it is replacing. */
      sha256: string;
      binary: boolean;
      tooLarge: boolean;
      /**
       * A save on its way to the machine, with the text it carries: the
       * spinner, and Save off. Null when none is.
       */
      saving: string | null;
      /** Why the last save did not happen. */
      error: string | null;
      /**
       * The file changed on the machine while the person was editing: a
       * save would not go over it unless they say so. `diskSha256` is
       * what it is there now, which "Save anyway" replaces.
       */
      changedOnDisk: { diskSha256: string | null } | null;
    };

export interface FilesState {
  /** undefined until the watch first says. */
  machine: Machine | null | undefined;
  listings: Record<string, Listing>;
  open: Record<string, boolean>;
  file: OpenFile | null;
  /** When the last save landed, for "Saved" in the status line. */
  savedAt: number | null;
}

export type FilesAction =
  | { type: 'machineSeen'; machine: Machine | null }
  | { type: 'folderLoading'; path: string }
  | { type: 'folderListed'; path: string; entries: Entry[] }
  | { type: 'folderFailed'; path: string; message: string }
  | { type: 'folderToggled'; path: string }
  | { type: 'fileOpening'; path: string }
  | { type: 'fileRead'; path: string; read: FileRead }
  | { type: 'fileFailed'; path: string; message: string }
  | { type: 'fileClosed' }
  | { type: 'edited'; text: string }
  | { type: 'saveSent'; content: string }
  | { type: 'saved'; sha256: string; at: number }
  | { type: 'saveFailed'; message: string }
  /** The machine refused the save: the file changed there since it was read. */
  | { type: 'saveConflict'; message: string; diskSha256: string | null }
  /** The open file read again after the watch said the folder changed. */
  | { type: 'fileRefreshed'; path: string; read: FileRead };

export function initialFilesState(machine: Machine | null | undefined = undefined): FilesState {
  return { machine, listings: {}, open: { '': true }, file: null, savedAt: null };
}

/** A child's path in the folder at `parent` ('' for the project folder). */
export function childPath(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name;
}

export function filesReducer(state: FilesState, action: FilesAction): FilesState {
  switch (action.type) {
    case 'machineSeen':
      return { ...state, machine: action.machine };
    case 'folderLoading':
      // A folder read again keeps its rows on screen until the answer.
      return state.listings[action.path]?.state === 'ready'
        ? state
        : { ...state, listings: { ...state.listings, [action.path]: { state: 'loading' } } };
    case 'folderListed':
      return {
        ...state,
        listings: {
          ...state.listings,
          [action.path]: { state: 'ready', entries: action.entries },
        },
      };
    case 'folderFailed':
      return {
        ...state,
        listings: {
          ...state.listings,
          [action.path]: { state: 'error', message: action.message },
        },
      };
    case 'folderToggled':
      return { ...state, open: { ...state.open, [action.path]: !state.open[action.path] } };
    case 'fileOpening':
      return { ...state, file: { path: action.path, state: 'loading' } };
    case 'fileRead':
      if (state.file?.path !== action.path) return state;
      return {
        ...state,
        file: {
          path: action.path,
          state: 'ready',
          saved: action.read.content,
          draft: action.read.content,
          sha256: action.read.sha256,
          binary: action.read.binary,
          tooLarge: action.read.tooLarge,
          saving: null,
          error: null,
          changedOnDisk: null,
        },
      };
    case 'fileFailed':
      if (state.file?.path !== action.path) return state;
      return { ...state, file: { path: action.path, state: 'error', message: action.message } };
    case 'fileClosed':
      return { ...state, file: null };
  }
  const file = state.file;
  if (file?.state !== 'ready') return state;
  switch (action.type) {
    case 'edited':
      return { ...state, file: { ...file, draft: action.text, error: null } };
    case 'saveSent':
      return { ...state, file: { ...file, saving: action.content, error: null } };
    case 'saved':
      // What was sent is what the machine now has. Typing that went on
      // while the save was on its way stays in the editor, unsaved.
      return {
        ...state,
        savedAt: action.at,
        file: {
          ...file,
          saving: null,
          saved: file.saving ?? file.draft,
          sha256: action.sha256,
          changedOnDisk: null,
        },
      };
    case 'saveFailed':
      return { ...state, file: { ...file, saving: null, error: action.message } };
    case 'saveConflict':
      return {
        ...state,
        file: {
          ...file,
          saving: null,
          error: action.message,
          changedOnDisk: { diskSha256: action.diskSha256 },
        },
      };
    case 'fileRefreshed': {
      if (action.path !== file.path || action.read.sha256 === file.sha256 || file.saving !== null) {
        return state;
      }
      // Nothing typed here: the editor shows what the machine has now.
      if (!isDirty(file)) {
        return {
          ...state,
          file: {
            ...file,
            saved: action.read.content,
            draft: action.read.content,
            sha256: action.read.sha256,
            binary: action.read.binary,
            tooLarge: action.read.tooLarge,
            error: null,
            changedOnDisk: null,
          },
        };
      }
      // Typed here and changed there: the typing stays, and a save asks first.
      return { ...state, file: { ...file, changedOnDisk: { diskSha256: action.read.sha256 } } };
    }
  }
  return state;
}

/** The text and base a press of Save sends now; null when Save is off. */
export function saveRequest(
  state: FilesState,
  options: { anyway?: boolean } = {}
): { path: string; content: string; base: string } | null {
  const file = state.file;
  if (!canSave(state, options)) return null;
  if (file?.state !== 'ready') return null;
  const base =
    options.anyway && file.changedOnDisk ? (file.changedOnDisk.diskSha256 ?? '') : file.sha256;
  return { path: file.path, content: file.draft, base };
}

export function isDirty(file: OpenFile | null): boolean {
  return file?.state === 'ready' && file.draft !== file.saved;
}

/** Whether the file can be edited here: read whole, as text, with the machine on the line. */
export function canEdit(state: FilesState): boolean {
  const file = state.file;
  return (
    file?.state === 'ready' && !file.binary && !file.tooLarge && state.machine?.connected === true
  );
}

/**
 * Save is on for an edited text file, while the machine is on the line
 * and no save is on its way; a file changed on the machine meanwhile
 * saves only "anyway".
 */
export function canSave(state: FilesState, options: { anyway?: boolean } = {}): boolean {
  const file = state.file;
  if (file?.state !== 'ready' || !canEdit(state) || file.saving !== null) return false;
  if (file.changedOnDisk && !options.anyway) return false;
  return isDirty(file) || (options.anyway === true && file.changedOnDisk !== null);
}

export interface TreeRow {
  path: string;
  name: string;
  kind: Entry['kind'];
  depth: number;
  open: boolean;
  /** A folder whose listing is loading, failed or empty: the line under it. */
  note: string | null;
}

/** The tree's rows, top to bottom: each open folder's entries under it. */
export function treeRows(state: FilesState): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (folder: string, depth: number) => {
    const listing = state.listings[folder];
    if (listing?.state !== 'ready') return;
    for (const entry of listing.entries) {
      const path = childPath(folder, entry.name);
      const open = entry.kind === 'dir' && state.open[path] === true;
      const inside = state.listings[path];
      rows.push({
        path,
        name: entry.name,
        kind: entry.kind,
        depth,
        open,
        note: !open
          ? null
          : inside?.state === 'loading' || inside === undefined
            ? 'Reading…'
            : inside.state === 'error'
              ? inside.message
              : inside.entries.length === 0
                ? 'Empty'
                : null,
      });
      if (open) walk(path, depth + 1);
    }
  };
  walk('', 0);
  return rows;
}

/** The folders to read again when the watch says the folder changed: the open ones, read before. */
export function foldersToRefresh(state: FilesState): string[] {
  return Object.keys(state.listings)
    .filter((path) => path === '' || state.open[path] === true)
    .filter((path) => {
      // Inside a closed folder it is not on screen.
      const parts = path.split('/');
      return parts.every((_, at) => at === 0 || state.open[parts.slice(0, at).join('/')] === true);
    })
    .sort();
}

/** What the strip over the editor says, and how. */
export function statusLine(
  state: FilesState
): { tone: 'busy' | 'warn' | 'error' | 'quiet'; text: string } | null {
  const file = state.file;
  if (file?.state !== 'ready') return null;
  const where = state.machine?.label ? `on ${state.machine.label}` : 'on your machine';
  if (file.saving !== null) return { tone: 'busy', text: `Writing to ${file.path} ${where}…` };
  if (file.changedOnDisk) {
    return {
      tone: 'warn',
      text: `${file.path} changed ${where} since you opened it. Reload to see it, or save anyway to replace it.`,
    };
  }
  if (file.error) return { tone: 'error', text: file.error };
  if (file.binary) return { tone: 'quiet', text: 'Not a text file: it is not shown here.' };
  if (file.tooLarge) return { tone: 'quiet', text: 'Too large to show here.' };
  if (state.machine?.connected !== true) {
    return { tone: 'warn', text: 'Your machine is not connected: this file cannot be saved now.' };
  }
  if (isDirty(file)) return { tone: 'quiet', text: 'Unsaved changes' };
  if (state.savedAt !== null) return { tone: 'quiet', text: `Saved ${where}` };
  return null;
}

/** What the tab says instead of the tree, when it cannot show one. */
export function emptyNotice(state: FilesState): string | null {
  if (state.machine === undefined) return null;
  if (state.machine === null) {
    return 'No machine has been connected to this project yet. Start the Renkei CLI in the project’s folder to see its files here.';
  }
  if (!state.machine.connected) {
    return `${state.machine.label} is not connected. Start the Renkei CLI in ${state.machine.root} to see and edit its files here.`;
  }
  return null;
}
