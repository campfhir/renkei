/**
 * why: the space's own handler reads `chatId` from the path, so re-exported
 * here it relays under the chat's path, and the address a chat answers with is one
 * of its own.
 */
export {
  GET,
  HEAD,
  POST,
  PUT,
  PATCH,
  DELETE,
  OPTIONS,
} from '../../../../../../previews/[name]/app/[[...path]]/route';
