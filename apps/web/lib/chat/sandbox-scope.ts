/**
 * invariant: a code space's chats share one sandbox scratch space
 * (migration 169), because they work in one checkout and the space page
 * shows them side by side, so a file staged in one is there for the next.
 * Any other chat has its own.
 *
 * security: nothing staged from one chat or space is listed, read or
 * brought back from another.
 */
export function sandboxScopeOf(
  chat: { id: string },
  space: { id: string; kind: string } | null
): string {
  return space?.kind === 'code' ? `space:${space.id}` : `chat:${chat.id}`;
}
