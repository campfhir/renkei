/**
 * The API base for a code space's checkout routes. With a chat they are
 * the chat's own — its worktree is the checkout it works in
 * (`…/chats/[chatId]/files`, `/diff`, `/commit` and the rest); without
 * one, the space's base clone. Environment, pull requests and the rest
 * of the space's state stay at the space's own address.
 */
export function codeSpaceUrl(
  spaceId: string,
  chatId?: string | null,
  options: { local?: boolean } = {}
): string {
  // A local code space's chat: the same routes, answered by its owner's
  // machine (lib/code/local/pane.ts).
  if (options.local && chatId) return `/api/code/local/spaces/${spaceId}/pane/${chatId}`;
  return `/api/code/spaces/${spaceId}${chatId ? `/chats/${chatId}` : ''}`;
}
