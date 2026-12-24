/**
 * Which space a log line is about, in words — `space` (its name) and
 * `repo` (a code space's repository) on every stored line that names one
 * by id.
 *
 * Done where lines are stored rather than at each `logger` call: a line
 * says `spaceId`, `chatId` or a sandbox's `scope`, and `namingSpaces`
 * adds the names on its way into the log table. What the call site gave
 * under either name is kept. Lines from the browser (`client/…`) are left
 * alone: an id in one is the browser's word, and the route that takes them
 * names a space only once it knows the person may open it.
 *
 * Remembered for five minutes, as people and agents are (actors.ts).
 */

import type { LogAdapter, LogRecord } from '@campfhir/bored-logs';
import { getDataStore } from './store/registry';

export interface SpaceFields {
  /** The space's name. */
  space?: string;
  /** Its repository, `owner/name`, when it is a code space with one. */
  repo?: string;
}

const CACHE_TTL_MS = 5 * 60_000;
const MAX_ENTRIES = 2_000;
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const ID = new RegExp(`^${UUID}$`, 'i');
const SCOPE = new RegExp(`^(?:code|chat)-space:(${UUID})$`, 'i');

type Named = { spaceId: string } | { chatId: string };
/** By `space:<id>` or `chat:<id>`; the promise, so lines written together make one read. */
const known = new Map<string, { fields: Promise<SpaceFields>; expiresAt: number }>();

/** What a line's attributes say about its space: the space itself, or a chat that may be in one. */
function spaceNamedBy(attrs: Record<string, unknown>): Named | null {
  const { component, spaceId, scope, subject, chatId } = attrs;
  if (typeof component === 'string' && component.startsWith('client/')) return null;
  if (typeof spaceId === 'string' && ID.test(spaceId)) return { spaceId };
  // A sandbox's scope; inside one, a checkout's calls carry it as their subject.
  for (const key of [scope, subject]) {
    const found = typeof key === 'string' ? SCOPE.exec(key)?.[1] : undefined;
    if (found) return { spaceId: found };
  }
  return typeof chatId === 'string' && ID.test(chatId) ? { chatId } : null;
}

async function lookUp(named: Named): Promise<SpaceFields> {
  try {
    const store = getDataStore();
    const spaceId =
      'spaceId' in named ? named.spaceId : (await store.chats.get(named.chatId))?.spaceId;
    const space = spaceId ? await store.spaces.get(spaceId) : null;
    if (!space) return {};
    return { space: space.name, ...(space.repoFullName ? { repo: space.repoFullName } : {}) };
  } catch {
    // Logging is never worth failing the work it describes.
    return {};
  }
}

function fieldsOf(named: Named): Promise<SpaceFields> {
  const key = 'spaceId' in named ? `space:${named.spaceId}` : `chat:${named.chatId}`;
  const hit = known.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.fields;
  if (known.size >= MAX_ENTRIES) known.clear();
  const fields = lookUp(named);
  known.set(key, { fields, expiresAt: Date.now() + CACHE_TTL_MS });
  return fields;
}

/** A space's log attributes; empty when there is no such space. Never throws. */
export async function spaceAttrs(spaceId: string | null | undefined): Promise<SpaceFields> {
  return spaceId && ID.test(spaceId) ? fieldsOf({ spaceId }) : {};
}

/** `adapter`, storing each line with the name and repository of the space it is about. */
export function namingSpaces<T extends LogAdapter>(adapter: T): T {
  const write = adapter.write.bind(adapter);
  const flush = adapter.flush?.bind(adapter);
  const close = adapter.close?.bind(adapter);
  /** Lines waiting on a name: a flush or a close must not leave them behind. */
  const waiting = new Set<Promise<void>>();

  adapter.write = (record: LogRecord) => {
    const named = spaceNamedBy(record.attrs);
    if (!named) return write(record);
    const written = fieldsOf(named)
      .then((fields) => write({ ...record, attrs: { ...fields, ...record.attrs } }))
      .finally(() => waiting.delete(written));
    waiting.add(written);
    return written;
  };
  adapter.flush = async () => {
    await Promise.allSettled(waiting);
    await flush?.();
  };
  adapter.close = async () => {
    await Promise.allSettled(waiting);
    await close?.();
  };
  return adapter;
}

/** Test seam. */
export function resetSpaceNames(): void {
  known.clear();
}
