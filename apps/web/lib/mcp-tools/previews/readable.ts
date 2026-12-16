/**
 * invariant: for the connectors whose ids are opaque handles (Mirth, OnBase,
 * Zoom), an argument is sometimes what the person typed (a channel's name, a
 * document type's name) and sometimes an id the model copied from a listing.
 * A typed name reads fine and is kept. Anything that looks like an id is
 * never shown: the card says the name a lookup (../lookup.ts) found, or the
 * generic phrase ("the channel").
 */

import type { Names } from './card';
import { named, strings, text } from './card';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPAQUE = /^[A-Za-z0-9\-_=]{20,}$/;

/** invariant: a handle rather than wording is a UUID, a bare number, or a long opaque token. */
export function looksLikeId(value: unknown): boolean {
  const v = text(value);
  if (!v) return false;
  if (UUID.test(v) || /^\d+$/.test(v)) return true;
  return OPAQUE.test(v) && /\d/.test(v) && /[a-z]/.test(v) && /[A-Z]/.test(v);
}

export function readable(value: unknown): string {
  const v = text(value);
  return v && !looksLikeId(v) ? v : '';
}

export function labelOr(names: Names, kind: string, value: unknown, generic: string): string {
  return named(names, kind, value) || readable(value) || generic;
}

export function labelsOr(names: Names, kind: string, value: unknown, generic: string): string[] {
  const items = Array.isArray(value) ? strings(value) : text(value) ? [text(value)] : [];
  return items.map((item) => labelOr(names, kind, item, generic));
}

/**
 * why: empty when either the key or the name is missing, so a lookup can
 * spread it and write a name only when it has one.
 */
export function found(kind: string, ref: unknown, name: unknown): Record<string, string> {
  const key = text(ref);
  const value = text(name);
  return key && value ? { [`${kind}:${key}`]: value } : {};
}
