/** invariant: the same values as upload-queue.model.ts's UploadFilter. */
export type UploadFilter = 'all' | 'failed';

export type AddFilesDestination = 'checkout' | 'artifacts';

export interface PickedFile {
  name: string;
  size: number;
}

export interface AddFilesState<F extends PickedFile = PickedFile> {
  destination: AddFilesDestination;
  folder: string;
  files: F[];
  /**
   * invariant: the batch Add started, while the dialog shows its table; null
   * while choosing.
   */
  batchId: string | null;
  filter: UploadFilter;
}

export type AddFilesAction<F extends PickedFile = PickedFile> =
  | { type: 'destination'; destination: AddFilesDestination }
  | { type: 'folder'; folder: string }
  | { type: 'picked'; files: F[] }
  | { type: 'removed'; file: F }
  | { type: 'started'; batchId: string }
  | { type: 'filter'; filter: UploadFilter }
  | { type: 'addMore' };

export function initialAddFiles<F extends PickedFile>(): AddFilesState<F> {
  return { destination: 'checkout', folder: '', files: [], batchId: null, filter: 'all' };
}

export function addFilesReducer<F extends PickedFile>(
  state: AddFilesState<F>,
  action: AddFilesAction<F>
): AddFilesState<F> {
  switch (action.type) {
    case 'destination':
      return { ...state, destination: action.destination };
    case 'folder':
      return { ...state, folder: action.folder };
    case 'picked': {
      if (action.files.length === 0) return state;

      const names = new Set(state.files.map((file) => file.name));
      const fresh: F[] = [];
      for (const file of action.files) {
        if (names.has(file.name)) continue;
        names.add(file.name);
        fresh.push(file);
      }
      return { ...state, files: [...state.files, ...fresh] };
    }
    case 'removed':
      return { ...state, files: state.files.filter((file) => file !== action.file) };
    case 'started':
      return { ...state, batchId: action.batchId, files: [] };
    case 'filter':
      return { ...state, filter: action.filter };
    case 'addMore':
      return { ...state, batchId: null, filter: 'all' };
  }
}

export function checkoutPath(folder: string, name: string): string {
  const prefix = folder.trim().replace(/^\/+|\/+$/g, '');
  return prefix ? `${prefix}/${name}` : name;
}

export function listedAs(state: AddFilesState, name: string): string {
  return state.destination === 'checkout' ? checkoutPath(state.folder, name) : name;
}

export function canAdd(state: AddFilesState): boolean {
  return state.files.length > 0;
}

export function addLabel(state: AddFilesState): string {
  const base = state.destination === 'checkout' ? 'Add to repository' : 'Add to artifacts';
  return state.files.length > 1 ? `${base} (${state.files.length})` : base;
}

/** invariant: null with no files picked. */
export function countLabel(state: AddFilesState): string | null {
  const count = state.files.length;
  if (count === 0) return null;
  return `${count} file${count === 1 ? '' : 's'}`;
}

export function batchPlan<F extends PickedFile>(
  state: AddFilesState<F>,
  spaceName: string
): {
  title: string;
  destination: AddFilesDestination;
  items: { file: F; label: string; path: string }[];
} {
  const toCheckout = state.destination === 'checkout';
  return {
    title: toCheckout
      ? `Add files to the checkout of ${spaceName}`
      : `Add artifacts to ${spaceName}`,
    destination: state.destination,
    items: state.files.map((file) => {
      const path = checkoutPath(state.folder, file.name);
      return { file, path, label: toCheckout ? path : `${file.name} → artifacts` };
    }),
  };
}
