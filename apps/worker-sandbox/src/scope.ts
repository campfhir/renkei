/**
 * invariant: a scope is `chat:<id>` or `space:<id>`, or nothing for the
 * person's own scratch space (migration 169, store.ts's SandboxTarget).
 */

const SCOPE_PATTERN = /^(chat|space):[0-9a-f-]{36}$/i;

/** invariant: '' for no scope, null for one that is not well-formed. */
export function scopeOf(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return '';
  return typeof value === 'string' && SCOPE_PATTERN.test(value) ? value : null;
}
