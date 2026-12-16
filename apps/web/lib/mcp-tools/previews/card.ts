/**
 * invariant: a builder is a pure function from the call's arguments to the
 * card its person should see (act-card.ts says what a card is made of). It
 * does no I/O.
 *
 * why: registration enumerates builders without a database or a provider, so
 * a builder can only show what the arguments hold. Where a card would be
 * better for knowing the current state (the status an issue is in now, the
 * title of the message being moved), the argument is all there is and the
 * card says what it can: the key, the id, the name it was given.
 */

import type { ActCardSpec, Person, Ref } from '@/lib/mcp-widgets/src/act-card';

export type Args = Record<string, unknown>;

export interface PreviewSpec extends ActCardSpec {
  /**
   * why: for a tool with its own "preview, then call again with confirm:
   * true" step (JSM Ops), the card is that preview, so its button supplies
   * the confirm.
   */
  confirmWith?: Args;
}

/**
 * invariant: keyed `kind:id`, looked up before the builder runs
 * (../lookup.ts). A missing entry means the lookup failed or found nothing,
 * and the builder then names the thing generically ("the sprint"). An id is a
 * handle for the confirm call, never wording for a person.
 */
export type Names = Readonly<Record<string, string>>;

export const nameKey = (kind: string, id: string): string => `${kind}:${id}`;

export const named = (names: Names, kind: string, id: unknown): string =>
  names[nameKey(kind, text(id))] ?? '';

export const nameOr = (names: Names, kind: string, id: unknown, generic: string): string =>
  named(names, kind, id) || generic;

export type PreviewBuilder = (args: Args, names: Names) => PreviewSpec;

/** invariant: the card says the staged file's name and links to it, never the file's id. */
export function stagedDocument(
  names: Names,
  fileId: unknown
): { summary: string; link?: { href: string; label: string } } {
  const file = named(names, 'xml file', fileId);
  const length = Number(named(names, 'xml length', fileId));
  const href = named(names, 'xml link', fileId);
  if (!file) return { summary: 'A staged file; it could not be read here.' };
  const size = length > 0 ? ` (${length.toLocaleString('en')} characters)` : '';
  return {
    summary: `${file}${size}`,
    ...(href ? { link: { href, label: `Open ${file}` } } : {}),
  };
}

export const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';

export const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(text).filter(Boolean) : [];

export const record = (value: unknown): Args =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

export const records = (value: unknown): Args[] => (Array.isArray(value) ? value.map(record) : []);

export const yes = (value: unknown): boolean => value === true;

export function ref(label: string, title?: string, context?: string): Ref {
  return {
    label,
    ...(title ? { title } : {}),
    ...(context ? { context } : {}),
  };
}

export function clip(value: string, max = 4000): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export function people(values: string[], kind: Person['kind'] = 'user'): Person[] {
  return values.map((name) => ({ name, kind }));
}

export function show(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  return typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : clip(JSON.stringify(value), 600);
}

export function count(n: number, noun: string, plural = `${noun}s`): string {
  return `${n} ${n === 1 ? noun : plural}`;
}
