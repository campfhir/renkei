/**
 * Where the organization's message service is and who the app is to it:
 * the `message_service` setting, edited on Organization › Mail. There is
 * no secret in it; the app proves who it is with a key of its own
 * (keys.ts).
 */

import { configCacheTtlMs, getDataStore } from '@renkei/db';
import {
  NO_MESSAGE_SERVICE,
  parseMessageServiceSettings,
  tidied,
  type MessageServiceSettings,
} from './rules';

export * from './rules';

const KEY = 'message_service';
const CACHE_TTL_MS = 60_000;
let cache: { value: MessageServiceSettings; expiresAt: number } | null = null;

/** Never throws: a database that cannot answer reads as no service. */
export async function getMessageServiceSettings(
  options: { fresh?: boolean } = {}
): Promise<MessageServiceSettings> {
  if (!options.fresh && cache && cache.expiresAt > Date.now()) return cache.value;
  try {
    const value = parseMessageServiceSettings(await getDataStore().settings.get(KEY));
    cache = { value, expiresAt: Date.now() + configCacheTtlMs(CACHE_TTL_MS) };
    return value;
  } catch {
    return NO_MESSAGE_SERVICE;
  }
}

export async function saveMessageServiceSettings(settings: MessageServiceSettings): Promise<void> {
  await getDataStore().settings.set(KEY, tidied(settings));
  cache = null;
}
