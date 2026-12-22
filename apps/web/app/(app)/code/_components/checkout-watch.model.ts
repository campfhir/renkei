/**
 * The code pane following its checkout (use-checkout-watch.ts): what the
 * files watch says, which of it flashes and for how long, and what the
 * tree and the open files read again for it.
 *
 * A file flashes once for FLASH_MS: green when it was added, amber when it
 * changed, red when it was deleted. More changes while it flashes do not
 * start it over, and one that only goes on changing rests for REST_MS
 * before it flashes again, so a file written every second is not a
 * strobe. A closed folder flashes for what is inside it, amber when that
 * is a mixture. What the person did from the pane itself (a save) is not
 * news to them and does not flash.
 *
 * Tested in checkout-watch.model.test.ts.
 */

import { isRecord, isString } from '@renkei/guards';
import { folderOf } from './repo-tree.model';

export const FLASH_MS = 3_000;
export const REST_MS = 3_000;
/** How long after a save lands the watch may still say so. */
export const OWN_SAVE_MS = 5_000;
/** How soon a watch that found nothing to follow is tried again, while a reply is being written. */
export const RETRY_MS = 3_000;

/** One burst of changes, as the worker says it (files-watch.ts there). */
export interface CheckoutChanges {
  added: string[];
  changed: string[];
  deleted: string[];
  /** Folders where something git does not list came or went. */
  folders: string[];
  /** Another commit, or another branch. */
  head: boolean;
  /** Not every path is named. */
  more: boolean;
}

export type CheckoutEvent =
  | { type: 'ready' }
  | { type: 'changed'; changes: CheckoutChanges }
  /** The checkout is too large to follow, or the worker cannot. */
  | { type: 'unwatched' };

function pathsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(isString) : [];
}

/** An event's data as sent; null for anything else. */
export function checkoutEvent(data: unknown): CheckoutEvent | null {
  let parsed: unknown;
  try {
    parsed = isString(data) ? JSON.parse(data) : null;
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed.type === 'ready' || parsed.type === 'unwatched') return { type: parsed.type };
  if (parsed.type !== 'changed') return null;
  return {
    type: 'changed',
    changes: {
      added: pathsOf(parsed.added),
      changed: pathsOf(parsed.changed),
      deleted: pathsOf(parsed.deleted),
      folders: pathsOf(parsed.folders),
      head: parsed.head === true,
      more: parsed.more === true,
    },
  };
}

// ─── What flashes ──────────────────────────────────────────────────────────

export type FlashKind = 'added' | 'changed' | 'deleted';

export interface FlashState {
  /** Each file flashing, or resting from it, and when its flash ends. */
  files: Record<string, { kind: FlashKind; until: number }>;
  /** Files being saved from here: null while on the way, then until when the watch may say so. */
  saves: Record<string, number | null>;
  /** The time as last told. */
  now: number;
}

export type FlashAction =
  | { type: 'changed'; changes: CheckoutChanges; at: number }
  | { type: 'saveSent'; path: string }
  | { type: 'saveEnded'; path: string; ok: boolean; at: number }
  /** The clock, when `nextTick` said to look again. */
  | { type: 'ticked'; at: number }
  /** Flashing was turned off. */
  | { type: 'cleared' };

export const noFlashes: FlashState = { files: {}, saves: {}, now: 0 };

/** The person's own save, which the watch is only repeating. */
export function isOwnSave(state: FlashState, path: string, at: number): boolean {
  const until = state.saves[path];
  return until === null || (until !== undefined && until > at);
}

/** What a file that is still flashing for one thing flashes for once another happens. */
function merged(before: FlashKind, next: FlashKind): FlashKind {
  if (next === 'deleted') return 'deleted';
  if (before === 'deleted') return 'changed';
  return before;
}

export function flashReducer(state: FlashState, action: FlashAction): FlashState {
  switch (action.type) {
    case 'changed': {
      const { at, changes } = action;
      const files = { ...state.files };
      const flash = (path: string, kind: FlashKind) => {
        if (kind !== 'deleted' && isOwnSave(state, path, at)) return;
        const last = files[path];
        if (last && last.until > at) {
          files[path] = { kind: merged(last.kind, kind), until: last.until };
          return;
        }
        const repeats = last?.kind === 'changed' && kind === 'changed';
        if (repeats && last.until + REST_MS > at) return;
        files[path] = { kind, until: at + FLASH_MS };
      };
      for (const path of changes.added) flash(path, 'added');
      for (const path of changes.changed) flash(path, 'changed');
      for (const path of changes.deleted) flash(path, 'deleted');
      return { ...state, files, now: at };
    }
    case 'saveSent':
      return { ...state, saves: { ...state.saves, [action.path]: null } };
    case 'saveEnded': {
      const saves = { ...state.saves };
      if (action.ok) saves[action.path] = action.at + OWN_SAVE_MS;
      else delete saves[action.path];
      return { ...state, saves };
    }
    case 'ticked':
      return {
        files: Object.fromEntries(
          Object.entries(state.files).filter(([, file]) => file.until + REST_MS > action.at)
        ),
        saves: Object.fromEntries(
          Object.entries(state.saves).filter(([, until]) => until === null || until > action.at)
        ),
        now: action.at,
      };
    case 'cleared':
      return { ...state, files: {} };
  }
}

/** When something next stops flashing, or stops resting; null when nothing is. */
export function nextTick(state: FlashState): number | null {
  let next: number | null = null;
  for (const { until } of Object.values(state.files)) {
    const at = until > state.now ? until : until + REST_MS;
    if (next === null || at < next) next = at;
  }
  return next;
}

/** What each file, and each folder above it, flashes for now. */
export function flashesOf(state: FlashState): ReadonlyMap<string, FlashKind> {
  const shown = new Map<string, FlashKind>();
  for (const [path, { kind, until }] of Object.entries(state.files)) {
    if (until <= state.now) continue;
    shown.set(path, kind);
    for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
      const folder = path.slice(0, end);
      const other = shown.get(folder);
      shown.set(folder, other === undefined || other === kind ? kind : 'changed');
    }
  }
  return shown;
}

// ─── What is read again ────────────────────────────────────────────────────

/** Everything on screen is read again rather than only what is named. */
export function readsEverything(changes: CheckoutChanges): boolean {
  return changes.head || changes.more;
}

/** The open files to read again: those named, or all of them. */
export function openFilesToRead(open: readonly string[], changes: CheckoutChanges): string[] {
  const named = new Set([...changes.added, ...changes.changed, ...changes.deleted]);
  return open.filter((path) => readsEverything(changes) || named.has(path));
}

/**
 * The folders to list again, of those listed: the one a changed file is
 * in (its size), and every one above a file that came or went, since a
 * folder comes and goes with what is in it.
 */
export function foldersToRead(listed: readonly string[], changes: CheckoutChanges): string[] {
  const moved = new Set(changes.folders);
  for (const path of changes.changed) moved.add(folderOf(path));
  for (const path of [...changes.added, ...changes.deleted]) {
    for (let folder = folderOf(path); ; folder = folderOf(folder)) {
      moved.add(folder);
      if (!folder) break;
    }
  }
  return listed.filter((folder) => moved.has(folder));
}
