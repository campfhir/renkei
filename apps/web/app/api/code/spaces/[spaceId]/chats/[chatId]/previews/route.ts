/**
 * why: the space's own handler reads `chatId` from the path, so re-exported
 * here it runs a preview in the chat's worktree rather than the space's base clone.
 */
export { GET, POST } from '../../../previews/route';
