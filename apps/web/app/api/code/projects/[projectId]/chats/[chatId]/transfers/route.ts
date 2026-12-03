/**
 * The same route as the project's own (`/transfers`), reached through a
 * chat: the file goes into the chat's worktree, and the chat is told
 * when it is there. The handler reads `chatId` from the path.
 */
export { POST } from '../../../transfers/route';
