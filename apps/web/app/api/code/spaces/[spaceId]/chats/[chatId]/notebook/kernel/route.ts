/**
 * why: the space's own handler reads `chatId` from the path, so re-exported
 * here it runs the notebook's kernel in the chat's worktree rather than the space's
 * base clone.
 */
export { GET, POST } from '../../../../notebook/kernel/route';
