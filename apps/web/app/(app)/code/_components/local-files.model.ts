export interface Entry {
  name: string;
  kind: 'file' | 'dir' | 'link' | 'other';
  size: number;
}

export interface Machine {
  label: string;
  root: string;
  connected: boolean;
}

export type Listing =
  { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; entries: Entry[] };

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
      /** invariant: the text as the machine has it, as last read or saved. */
      saved: string;
      draft: string;
      /** invariant: the checksum of `saved`, which a save says it is replacing. */
      sha256: string;
      binary: boolean;
      tooLarge: boolean;
      /** invariant: the text a save on its way to the machine carries; null when none is. */
      saving: string | null;
      error: string | null;
      /**
       * invariant: set when the file changed on the machine while the person
       * was editing. A save does not go over it unless they say so.
       * `diskSha256` is what it is there now, which "Save anyway" replaces.
       */
      changedOnDisk: { diskSha256: string | null } | null;
    };

export interface FilesState {
  /** invariant: undefined until the watch first says. */
  machine: Machine | null | undefined;
  listings: Record<string, Listing>;
  open: Record<string, boolean>;
  file: OpenFile | null;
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
  /** invariant: the machine refused the save because the file changed there since it was read. */
  | { type: 'saveConflict'; message: string; diskSha256: string | null }
  | { type: 'fileRefreshed'; path: string; read: FileRead };

export function initialFilesState(machine: Machine | null | undefined = undefined): FilesState {
  return { machine, listings: {}, open: { '': true }, file: null, savedAt: null };
}

/** invariant: `parent` is '' for the space folder. */
export function childPath(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name;
}

export function filesReducer(state: FilesState, action: FilesAction): FilesState {
  switch (action.type) {
    case 'machineSeen':
      return { ...state, machine: action.machine };
    case 'folderLoading':
      // why: a folder read again keeps its rows on screen until the answer.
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
      // why: what was sent is what the machine now has. Typing that went on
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
      // why: nothing typed here, so the editor shows what the machine has now.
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
      // why: typed here and changed there, so the typing stays and a save asks
      // first.
      return { ...state, file: { ...file, changedOnDisk: { diskSha256: action.read.sha256 } } };
    }
  }
  return state;
}

/** invariant: null when Save is off. */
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

export function canEdit(state: FilesState): boolean {
  const file = state.file;
  return (
    file?.state === 'ready' && !file.binary && !file.tooLarge && state.machine?.connected === true
  );
}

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
  /** invariant: the line under a folder whose listing is loading, failed or empty. */
  note: string | null;
}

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

export function foldersToRefresh(state: FilesState): string[] {
  return Object.keys(state.listings)
    .filter((path) => path === '' || state.open[path] === true)
    .filter((path) => {
      // why: inside a closed folder it is not on screen.
      const parts = path.split('/');
      return parts.every((_, at) => at === 0 || state.open[parts.slice(0, at).join('/')] === true);
    })
    .sort();
}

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

export function emptyNotice(state: FilesState): string | null {
  if (state.machine === undefined) return null;
  if (state.machine === null) {
    return 'No machine has been connected to this space yet. Start the Renkei CLI in the space’s folder to see its files here.';
  }
  if (!state.machine.connected) {
    return `${state.machine.label} is not connected. Start the Renkei CLI in ${state.machine.root} to see and edit its files here.`;
  }
  return null;
}
