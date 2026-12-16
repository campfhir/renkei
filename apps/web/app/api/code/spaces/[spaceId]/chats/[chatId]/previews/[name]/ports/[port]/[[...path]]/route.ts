/**
 * why: the space's own handler reads `chatId` from the path, so re-exported
 * here it relays the chat's previews.
 */
export {
  GET,
  HEAD,
  POST,
  PUT,
  PATCH,
  DELETE,
  OPTIONS,
} from '../../../../../../../previews/[name]/ports/[port]/[[...path]]/route';
