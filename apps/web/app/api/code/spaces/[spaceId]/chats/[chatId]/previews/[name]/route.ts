/**
 * why: the space's own handler reads `chatId` from the path, so re-exported
 * here it serves the chat's previews.
 */
export { GET, DELETE } from '../../../../previews/[name]/route';
