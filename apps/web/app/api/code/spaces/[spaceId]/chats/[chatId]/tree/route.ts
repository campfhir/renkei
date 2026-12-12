/**
 * The same route as the space's own (`/tree`), reached through a chat:
 * the chat's worktree is the checkout it works in, rather than the
 * space's base clone. The handler reads `chatId` from the path.
 */
export { GET } from '../../../tree/route';
