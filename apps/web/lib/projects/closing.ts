/**
 * How a project ends. Its project manager marks it completed — it did
 * what it set out to do — or cancelled, which says why. A closed project
 * is read by everyone on it and changed by nobody until the manager
 * opens it again. A closed project can be archived: it leaves its
 * people's lists and is still found under Archived, with nothing
 * deleted.
 */

import { isRecord } from '@renkei/guards';
import type { Read } from './requests';
import type { ProjectRole } from './roles';

export const CLOSING_NOTE_MAX_CHARS = 1_000;

export type ClosedAs = 'completed' | 'cancelled';
export const isClosedAs = (value: unknown): value is ClosedAs =>
  value === 'completed' || value === 'cancelled';

export const CLOSED_LABEL: Record<ClosedAs, string> = {
  completed: 'Completed',
  cancelled: 'Cancelled',
};
export const CLOSED_MEANS: Record<ClosedAs, string> = {
  completed: 'It did what it set out to do.',
  cancelled: 'It stopped before it was done.',
};

/** How a project ended, as its pages show it. */
export interface ClosedView {
  as: ClosedAs;
  /** When, as an instant. */
  at: string;
  by: string | null;
  /** The note it was closed with; null for none, or while the project's key does not open. */
  note: string | null;
  /** Whether it has been put away, off its people's lists. */
  archived: boolean;
}

/** Only the project manager closes a project, opens it again and archives it. */
export const canCloseProject = (role: ProjectRole): boolean => role === 'manager';

/** What a closed project answers to anyone trying to change it. */
export const closedRefusal = (as: ClosedAs): string =>
  `This project is ${as}. Its project manager can open it again.`;

export type Closing =
  | { step: 'close'; as: ClosedAs; note: string | null }
  | { step: 'reopen' }
  | { step: 'archive'; archived: boolean };

/** `{ close, note? }`, `{ reopen: true }` or `{ archive: true | false }`. */
export function readClosing(body: unknown): Read<Closing> {
  const refuse = (error: string): { ok: false; error: string } => ({ ok: false, error });
  if (!isRecord(body)) return refuse('Say how the project ended.');
  if (body.reopen === true) return { ok: true, value: { step: 'reopen' } };
  if (typeof body.archive === 'boolean')
    return { ok: true, value: { step: 'archive', archived: body.archive } };
  if (!isClosedAs(body.close)) return refuse('Say whether it was completed or cancelled.');
  const note =
    typeof body.note === 'string'
      ? body.note.trim().slice(0, CLOSING_NOTE_MAX_CHARS) || null
      : null;
  if (body.close === 'cancelled' && !note)
    return refuse('Say why it was cancelled, for whoever reads this later.');
  return { ok: true, value: { step: 'close', as: body.close, note } };
}

/** Which list a project is on: the ones running, the ones that ended, the ones put away. */
export type Shelf = 'active' | 'closed' | 'archived';
export const SHELVES: readonly Shelf[] = ['active', 'closed', 'archived'];
export const SHELF_LABEL: Record<Shelf, string> = {
  active: 'Active',
  closed: 'Closed',
  archived: 'Archived',
};

/** The list an address names; the running ones for none, or one it does not know. */
export const shelfNamed = (value: string | undefined): Shelf =>
  SHELVES.find((shelf) => shelf === value) ?? 'active';

/** The projects on each list, as given. */
export function shelved<T extends { closed: Pick<ClosedView, 'archived'> | null }>(
  projects: readonly T[]
): Record<Shelf, T[]> {
  const on = (shelf: Shelf) => projects.filter((project) => shelfOf(project) === shelf);
  return { active: on('active'), closed: on('closed'), archived: on('archived') };
}

export const shelfOf = (project: { closed: Pick<ClosedView, 'archived'> | null }): Shelf =>
  project.closed === null ? 'active' : project.closed.archived ? 'archived' : 'closed';
