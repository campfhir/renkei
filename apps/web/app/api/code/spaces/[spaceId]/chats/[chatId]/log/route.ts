/**
 * why: the space's own handler reads `chatId` from the path, so re-exported
 * here it reads the chat's worktree rather than the space's base clone.
 */
export { GET } from '../../../log/route';
