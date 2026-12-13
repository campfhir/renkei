/**
 * The same route as the space's own (`/notebook/kernel`), reached
 * through a chat: the notebook's kernel runs in the chat's worktree
 * rather than the space's base clone. The handler reads `chatId` from
 * the path.
 */
export { GET, POST } from '../../../../notebook/kernel/route';
