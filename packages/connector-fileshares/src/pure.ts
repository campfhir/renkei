/**
 * why: client components import this entry
 * ('@renkei/connector-fileshares/pure') so their bundles never walk into the
 * protocol backends. Nothing here touches a socket, the database, or a
 * credential; the full barrel (index.ts) is for server code and the
 * fileshare worker.
 */

export {
  isShareProtocol,
  isToolAccess,
  type EntryKind,
  type RawEntry,
  type ShareConnection,
  type ShareEntry,
  type ShareProtocol,
  type ShareSummary,
  type ToolAccess,
} from './types';

export {
  childPath,
  isBoundaryPrefix,
  joinUnder,
  normalizePath,
  parentPath,
  windowsToUnix,
  type PathError,
} from './paths';

export { normalizeHostKeyFingerprint } from './host-key';
