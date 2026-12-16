/**
 * why: the space's own route (`/commit`), reached through a chat. The handler
 * reads `chatId` from the path and works in the chat's worktree rather than
 * the space's base clone.
 */
export { POST } from '../../../commit/route';
