/**
 * invariant: confirming sends one request for every file. The server takes
 * it as a job and works through the files after answering
 * (lib/chat/artifact-bulk-job.ts), and the library page shows how far it
 * got and what failed. So the dialog only waits for the request to be
 * taken: it closes when it is, and says why when it is not.
 *
 * invariant: on delete, the viewer's own files are removed for good; files
 * shared with them only leave their list.
 */

import type { ArtifactImpact, LibraryItem } from '@/lib/chat/artifact-library';

type Item = Pick<LibraryItem, 'id' | 'filename' | 'via' | 'spaces'>;

const plural = (count: number) => (count === 1 ? 'file' : 'files');

export interface BulkAddState {
  spaceId: string;
  mode: 'always' | 'on_demand';
  busy: boolean;
  error: string | null;
}

export type BulkAddAction =
  | { type: 'spaceChosen'; spaceId: string }
  | { type: 'modeChosen'; mode: 'always' | 'on_demand' }
  | { type: 'sent' }
  /** invariant: a null error means the server took the job; otherwise it refused, with why. */
  | { type: 'answered'; error: string | null };

export function initialBulkAdd(spaces: readonly { id: string }[]): BulkAddState {
  return {
    spaceId: spaces[0]?.id ?? '',
    mode: 'on_demand',
    busy: false,
    error: null,
  };
}

export function bulkAddReducer(state: BulkAddState, action: BulkAddAction): BulkAddState {
  switch (action.type) {
    case 'spaceChosen':
      return { ...state, spaceId: action.spaceId };
    case 'modeChosen':
      return { ...state, mode: action.mode };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'answered':
      return { ...state, busy: false, error: action.error };
  }
}

export interface BulkAddView<I> {
  target: { id: string; name: string } | null;

  toAdd: I[];
  /** example: "2 will be added." or "1 already in Billing; 2 will be added." */
  summary: string;
  label: string;
  disabled: boolean;
}

export function bulkAddView<I extends Item>(
  state: BulkAddState,
  items: readonly I[],
  spaces: readonly { id: string; name: string }[]
): BulkAddView<I> {
  const target = spaces.find((space) => space.id === state.spaceId) ?? null;
  const toAdd = items.filter((item) => !item.spaces.some((space) => space.id === state.spaceId));
  return {
    target,
    toAdd,
    summary:
      toAdd.length === items.length
        ? `${toAdd.length} will be added.`
        : `${items.length - toAdd.length} already in ${target?.name ?? 'this space'}; ${toAdd.length} will be added.`,
    label: `Add ${toAdd.length}`,
    disabled: state.busy || !target || toAdd.length === 0,
  };
}

/** example: "Add 1 file to a space". */
export function bulkAddTitle(count: number): string {
  return `Add ${count} ${plural(count)} to a space`;
}

export interface BulkDeleteState {
  /** invariant: by file id, for the owned files; null until every one has answered. */
  impacts: Readonly<Record<string, ArtifactImpact>> | null;
  busy: boolean;
  error: string | null;
}

export type BulkDeleteAction =
  | { type: 'impactsLoaded'; impacts: Record<string, ArtifactImpact> }
  | { type: 'sent' }
  /** invariant: a null error means the server took the job; otherwise it refused, with why. */
  | { type: 'answered'; error: string | null };

export const initialBulkDelete: BulkDeleteState = {
  impacts: null,
  busy: false,
  error: null,
};

export function bulkDeleteReducer(
  state: BulkDeleteState,
  action: BulkDeleteAction
): BulkDeleteState {
  switch (action.type) {
    case 'impactsLoaded':
      return { ...state, impacts: action.impacts };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'answered':
      return { ...state, busy: false, error: action.error };
  }
}

export function splitByOwner<I extends Item>(items: readonly I[]): { owned: I[]; left: I[] } {
  return {
    owned: items.filter((item) => item.via === 'owner'),
    left: items.filter((item) => item.via !== 'owner'),
  };
}

/** example: "schema.md: Billing, Priya", for an owned file someone else uses. */
export function deleteWarnings(
  items: readonly Item[],
  impacts: BulkDeleteState['impacts']
): { id: string; line: string }[] {
  return splitByOwner(items).owned.flatMap((item) => {
    const impact = impacts?.[item.id];
    if (!impact || (impact.spaces.length === 0 && impact.sharedWith.length === 0)) return [];
    const users = [
      ...impact.spaces.map((space) => space.name),
      ...impact.sharedWith.map((person) => person.name ?? person.email ?? '…'),
    ];
    return [{ id: item.id, line: `${item.filename}: ${users.join(', ')}` }];
  });
}

export function deleteSummary(items: readonly Item[]): string {
  const { owned, left } = splitByOwner(items);
  const parts: string[] = [];
  if (owned.length > 0) {
    parts.push(
      `${owned.length} ${owned.length === 1 ? 'file is' : 'files are'} yours and will be removed for good.`
    );
  }
  if (left.length > 0) {
    parts.push(
      `${left.length} shared with you ${left.length === 1 ? 'leaves' : 'leave'} your list; the owner keeps ${left.length === 1 ? 'it' : 'them'}.`
    );
  }
  return parts.join(' ');
}

export interface BulkDeleteView {
  loading: boolean;

  toRemove: string[];
  label: string;
  disabled: boolean;
}

export function bulkDeleteView(state: BulkDeleteState, items: readonly Item[]): BulkDeleteView {
  const loading = splitByOwner(items).owned.length > 0 && state.impacts === null;
  const toRemove = items.map((item) => item.id);
  return {
    loading,
    toRemove,
    label: `Delete ${toRemove.length}`,
    disabled: state.busy || loading || toRemove.length === 0,
  };
}

/** example: "Delete 2 files?". */
export function bulkDeleteTitle(count: number): string {
  return `Delete ${count} ${plural(count)}?`;
}
