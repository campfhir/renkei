/**
 * The sandbox scratch space a chat's tools stage in (migration 169). A
 * code space's chats share one — they work in one checkout, and the
 * space page shows them side by side — so a file staged in one is there
 * for the next; any other chat has its own. Nothing staged from one chat
 * or space is listed, read or brought back from another.
 */
export function sandboxScopeOf(
  chat: { id: string },
  space: { id: string; kind: string } | null
): string {
  return space?.kind === 'code' ? `project:${space.id}` : `chat:${chat.id}`;
}
