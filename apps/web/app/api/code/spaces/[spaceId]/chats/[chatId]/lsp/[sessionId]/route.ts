/**
 * why: the space's own handler reads `chatId` from the path, so re-exported
 * here it works in the chat's worktree rather than the space's base clone.
 */
export { POST, GET, DELETE } from '../../../../lsp/[sessionId]/route';
