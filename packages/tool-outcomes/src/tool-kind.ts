/**
 * why: the writer lives in `apps/web/lib/mcp-tools/kind-stamp.ts`, because
 * only registration knows the answer: it comes from the tool's own
 * `readOnlyHint` annotation, applied during a per-user registration against
 * a database. The reader lives here because the agents worker is what
 * consumes it, and the worker cannot import from `apps/web`. The two halves
 * share one key so they cannot disagree about the name of the thing.
 */

/** invariant: carries 'read' | 'act' on a tool result. */
export const KIND_META_KEY = 'renkei/kind';

export type ToolKind = 'read' | 'act';

/**
 * invariant: null means not known, never "read": a result recorded before
 * the stamp existed, or produced by a path that does not go through
 * registration. A caller that treats the absence as a read will
 * under-report what an agent did, which is the direction that matters.
 */
export function toolKindOf(meta: Record<string, unknown> | undefined): ToolKind | null {
  const value = meta?.[KIND_META_KEY];
  return value === 'read' || value === 'act' ? value : null;
}
