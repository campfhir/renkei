/**
 * why: the space's own handler reads `chatId` from the path, so re-exported
 * here it puts the file into the chat's worktree, and the chat is told when it is
 * there.
 */
export { POST } from '../../../transfers/route';
