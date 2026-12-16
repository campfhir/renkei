/**
 * why: deliberately the shape of `@renkei/settings` one scope down: a
 * key/value table with JSON values, projected into a typed interface with
 * explicit defaults and a short cache. Adding a preference is a field and
 * a default, never DDL, and nobody has to learn a second way to do it.
 *
 * why: a package rather than a module in `apps/web` because both sides
 * need it: the preferences page writes it, and the agents worker reads it
 * to decide whether a notification is worth writing at all. The worker
 * cannot import from `apps/web`.
 *
 * invariant: the shape and the rules live in `prefs.ts`, which touches no
 * database.
 */

import { configCacheTtlMs, getDataStore } from '@renkei/db';
import { ok, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import {
  CONNECTORS_KEY,
  DEFAULT_CONNECTOR_PREFS,
  DEFAULT_NOTIFICATION_PREFS,
  DEFAULT_THEME_PREFS,
  NOTIFICATIONS_KEY,
  THEME_KEY,
  DEFAULT_VOICE_PREFS,
  VOICE_KEY,
  COACH_MARKS_KEY,
  DEFAULT_COACH_MARK_PREFS,
  DEFAULT_IMAGE_PREFS,
  IMAGE_KEY,
  parseImagePrefs,
  type ImagePrefs,
  CHAT_MODEL_KEY,
  DEFAULT_CHAT_MODEL_PREFS,
  parseChatModelPrefs,
  type ChatModelPrefs,
  CODE_MODEL_KEY,
  DEFAULT_CODE_MODEL_PREFS,
  parseCodeModelPrefs,
  type CodeModelPrefs,
  CHAT_ARCHIVE_KEY,
  DEFAULT_CHAT_ARCHIVE_PREFS,
  parseChatArchivePrefs,
  type ChatArchivePrefs,
  CODE_WATCH_KEY,
  DEFAULT_CODE_WATCH_PREFS,
  parseCodeWatchPrefs,
  type CodeWatchPrefs,
  BRIEFING_KEY,
  DEFAULT_BRIEFING_PREFS,
  parseBriefingPrefs,
  type BriefingPrefs,
  parseCoachMarkPrefs,
  type CoachMarkPrefs,
  parseConnectorPrefs,
  parseNotificationPrefs,
  parseThemePrefs,
  parseVoicePrefs,
  type ConnectorPrefs,
  type NotificationPrefs,
  type ThemePrefs,
  type VoicePrefs,
  HIGH_RISK_KEYS,
  DEFAULT_HIGH_RISK_PREFS,
  parseHighRiskPrefs,
  type HighRiskKind,
  type HighRiskPrefs,
  DEFAULT_ORG_CODE_THEMES,
  parseOrgCodeThemes,
  type OrgCodeThemes,
} from './prefs';

export * from './prefs';

const CACHE_TTL_MS = 60_000;

interface CacheEntry {
  value: NotificationPrefs;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

const cacheKey = (subject: string) => `${subject}`;

/**
 * invariant: one atomic write in the store: named fields replace theirs,
 * the rest stay. Idempotent, and two patches of different fields made at
 * once both land.
 */
async function mergePrefs(
  subject: string,
  key: string,
  patch: object,
  cached: { delete(key: string): boolean }
): Promise<Result<void, 'DB_ERROR'>> {
  const written = await wrapAsync(
    () => getDataStore().userPreferences.merge(subject, key, { ...patch }),
    'DB_ERROR' as const
  );
  if (!written.ok) return written;
  cached.delete(cacheKey(subject));
  return ok();
}

/**
 * why: cached briefly for the caller that reads this on a hot path: the
 * worker, once per run.
 *
 * vendor: any surface a person can save from must pass `fresh`. The
 * setter does invalidate, but Next renders server components and route
 * handlers from separate module graphs, so a page can hold a cache the
 * route that just wrote never touched, and "save, reload, your change is
 * gone for a minute" is how a settings page teaches people to distrust it.
 *
 * why: never fails loudly: a database problem yields the defaults,
 * because refusing to write a notification when a preference row could
 * not be read loses the notification for good.
 */
export async function getNotificationPrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<NotificationPrefs> {
  const key = cacheKey(subject);
  const cached = cache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, NOTIFICATIONS_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_NOTIFICATION_PREFS;

  const value = parseNotificationPrefs(rowResult.val);
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

export async function patchNotificationPrefs(
  subject: string,
  patch: Partial<NotificationPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, NOTIFICATIONS_KEY, patch, cache);
}

const connectorCache = new Map<string, { value: ConnectorPrefs; expiresAt: number }>();

/**
 * why: same cache and `fresh` discipline as the notification preferences:
 * the connectors page renders from a server component and saves through a
 * route handler, two module graphs, so the page must read fresh or a
 * just-added card would vanish on reload for up to a minute.
 *
 * why: never fails loudly: a database problem shows the person nothing
 * added, which the page then fills from what they have actually connected.
 */
export async function getConnectorPrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<ConnectorPrefs> {
  const key = cacheKey(subject);
  const cached = connectorCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, CONNECTORS_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_CONNECTOR_PREFS;

  const value = parseConnectorPrefs(rowResult.val);
  connectorCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

export async function setConnectorPrefs(
  subject: string,
  prefs: ConnectorPrefs
): Promise<Result<void, 'DB_ERROR'>> {
  const written = await wrapAsync(
    () => getDataStore().userPreferences.set(subject, CONNECTORS_KEY, prefs),
    'DB_ERROR' as const
  );
  if (!written.ok) return written;

  connectorCache.delete(cacheKey(subject));
  return ok();
}

const themeCache = new Map<string, { value: ThemePrefs; expiresAt: number }>();

/**
 * why: same cache and `fresh` discipline as the other two: the
 * preferences page must read fresh (a change some other tab just saved
 * should show up here immediately) while the theme script that runs on
 * every page load is fine with up to a minute's staleness.
 *
 * why: never fails loudly: a database problem falls back to 'auto', which
 * is what an unset preference means anyway.
 */
export async function getThemePrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<ThemePrefs> {
  const key = cacheKey(subject);
  const cached = themeCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, THEME_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_THEME_PREFS;

  const value = parseThemePrefs(rowResult.val);
  themeCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

export async function patchThemePrefs(
  subject: string,
  patch: Partial<ThemePrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, THEME_KEY, patch, themeCache);
}

/** invariant: migration 209 seeds this org setting. */
const ORG_CODE_THEMES_KEY = 'code_themes';

let orgCodeThemesCache: { value: OrgCodeThemes; expiresAt: number } | null = null;

/**
 * why: kept here rather than in @renkei/settings because a person's pick
 * is resolved against it and the two are read together. Cached as the
 * organization's other configuration is (`configCacheTtlMs`).
 *
 * why: never fails loudly: a setting that was never written, or a
 * database that cannot answer, reads as the built-in pair. Those are the
 * only two cases in which the built-in colours are what is drawn.
 */
export async function getOrgCodeThemes(options: { fresh?: boolean } = {}): Promise<OrgCodeThemes> {
  const cached = orgCodeThemesCache;
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;
  const stored = await wrapAsync(
    () => getDataStore().settings.get(ORG_CODE_THEMES_KEY),
    'DB_ERROR' as const
  );
  if (!stored.ok) return DEFAULT_ORG_CODE_THEMES;
  const value = parseOrgCodeThemes(stored.val);
  orgCodeThemesCache = { value, expiresAt: Date.now() + configCacheTtlMs(CACHE_TTL_MS) };
  return value;
}

export async function setOrgCodeThemes(value: OrgCodeThemes): Promise<Result<void, 'DB_ERROR'>> {
  const written = await wrapAsync(
    () => getDataStore().settings.set(ORG_CODE_THEMES_KEY, value),
    'DB_ERROR' as const
  );
  if (!written.ok) return written;
  orgCodeThemesCache = null;
  return ok();
}

const voiceCache = new Map<string, { value: VoicePrefs; expiresAt: number }>();

/**
 * why: same cache and `fresh` discipline as the theme: the preferences
 * page and the chat's own voice menu both save it, and the chat page must
 * see that save on its next load.
 *
 * why: never fails loudly: a database problem reads as the defaults,
 * which is silence.
 */
export async function getVoicePrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<VoicePrefs> {
  const key = cacheKey(subject);
  const cached = voiceCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, VOICE_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_VOICE_PREFS;

  const value = parseVoicePrefs(rowResult.val);
  voiceCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

export async function patchVoicePrefs(
  subject: string,
  patch: Partial<VoicePrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, VOICE_KEY, patch, voiceCache);
}

const imageCache = new Map<string, { value: ImagePrefs; expiresAt: number }>();

/**
 * why: same cache and `fresh` discipline as the voice preferences: the
 * chat reads it per turn and can live with a minute's staleness, the
 * preferences page that saves it must pass `fresh`.
 *
 * why: never fails loudly: a database problem reads as "no preference",
 * which is the org's first image model.
 */
export async function getImagePrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<ImagePrefs> {
  const key = cacheKey(subject);
  const cached = imageCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, IMAGE_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_IMAGE_PREFS;

  const value = parseImagePrefs(rowResult.val);
  imageCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

export async function patchImagePrefs(
  subject: string,
  patch: Partial<ImagePrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, IMAGE_KEY, patch, imageCache);
}

const chatModelCache = new Map<string, { value: ChatModelPrefs; expiresAt: number }>();

/**
 * why: same cache and `fresh` discipline as the image preference: a new
 * chat can live with a minute's staleness, the preferences page that
 * saves it must pass `fresh`.
 *
 * why: never fails loudly: a database problem reads as "no preference",
 * which is the organization's default.
 */
export async function getChatModelPrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<ChatModelPrefs> {
  const key = cacheKey(subject);
  const cached = chatModelCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, CHAT_MODEL_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_CHAT_MODEL_PREFS;

  const value = parseChatModelPrefs(rowResult.val);
  chatModelCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

export async function patchChatModelPrefs(
  subject: string,
  patch: Partial<ChatModelPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, CHAT_MODEL_KEY, patch, chatModelCache);
}

/** why: a model's removal needs to know whom it leaves without their pick. */
export async function subjectsPreferringChatModel(modelId: string): Promise<string[]> {
  const rows = await getDataStore().userPreferences.listByKey(CHAT_MODEL_KEY);
  return rows
    .filter((row) => parseChatModelPrefs(row.value).modelId === modelId.toLowerCase())
    .map((row) => row.subject);
}

const codeModelCache = new Map<string, { value: CodeModelPrefs; expiresAt: number }>();

/**
 * why: same cache and `fresh` discipline as the chat model preference.
 * Never fails loudly: a database problem reads as "no preference", which
 * is the person's preferred chat model, else the organization's default.
 */
export async function getCodeModelPrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<CodeModelPrefs> {
  const key = cacheKey(subject);
  const cached = codeModelCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, CODE_MODEL_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_CODE_MODEL_PREFS;

  const value = parseCodeModelPrefs(rowResult.val);
  codeModelCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

export async function patchCodeModelPrefs(
  subject: string,
  patch: Partial<CodeModelPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, CODE_MODEL_KEY, patch, codeModelCache);
}

/** why: a model's removal needs to know whom it leaves without their pick. */
export async function subjectsPreferringCodeModel(modelId: string): Promise<string[]> {
  const rows = await getDataStore().userPreferences.listByKey(CODE_MODEL_KEY);
  return rows
    .filter((row) => parseCodeModelPrefs(row.value).modelId === modelId.toLowerCase())
    .map((row) => row.subject);
}

const coachMarkCache = new Map<string, { value: CoachMarkPrefs; expiresAt: number }>();

/**
 * why: same cache and `fresh` discipline as the theme: the tenant layout
 * reads it on every page and can live with a minute's staleness, while
 * the Tutorials page, where it is switched, must read fresh.
 *
 * why: never fails loudly: a database problem reads as the default, which
 * is on.
 */
export async function getCoachMarkPrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<CoachMarkPrefs> {
  const key = cacheKey(subject);
  const cached = coachMarkCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, COACH_MARKS_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_COACH_MARK_PREFS;

  const value = parseCoachMarkPrefs(rowResult.val);
  coachMarkCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

export async function patchCoachMarkPrefs(
  subject: string,
  patch: Partial<CoachMarkPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, COACH_MARKS_KEY, patch, coachMarkCache);
}

const chatArchiveCache = new Map<string, { value: ChatArchivePrefs; expiresAt: number }>();

/**
 * why: same cache and `fresh` discipline as the image preference: the
 * preferences page that saves it passes `fresh`. Never fails loudly: a
 * database problem reads as "never archive", which is the default.
 */
export async function getChatArchivePrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<ChatArchivePrefs> {
  const key = cacheKey(subject);
  const cached = chatArchiveCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, CHAT_ARCHIVE_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_CHAT_ARCHIVE_PREFS;

  const value = parseChatArchivePrefs(rowResult.val);
  chatArchiveCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

export async function patchChatArchivePrefs(
  subject: string,
  patch: Partial<ChatArchivePrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, CHAT_ARCHIVE_KEY, patch, chatArchiveCache);
}

const briefingCache = new Map<string, { value: BriefingPrefs; expiresAt: number }>();

/**
 * why: same cache and `fresh` discipline as the others. Never fails
 * loudly: a database problem reads as the defaults.
 */
export async function getBriefingPrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<BriefingPrefs> {
  const key = cacheKey(subject);
  const cached = briefingCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, BRIEFING_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_BRIEFING_PREFS;

  const value = parseBriefingPrefs(rowResult.val);
  briefingCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

export async function patchBriefingPrefs(
  subject: string,
  patch: Partial<BriefingPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, BRIEFING_KEY, patch, briefingCache);
}

const codeWatchCache = new Map<string, { value: CodeWatchPrefs; expiresAt: number }>();

/**
 * why: same cache and `fresh` discipline as the others. Never fails
 * loudly: a database problem reads as the defaults (watch, do not fix).
 */
export async function getCodeWatchPrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<CodeWatchPrefs> {
  const key = cacheKey(subject);
  const cached = codeWatchCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, CODE_WATCH_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_CODE_WATCH_PREFS;

  const value = parseCodeWatchPrefs(rowResult.val);
  codeWatchCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

export async function patchCodeWatchPrefs(
  subject: string,
  patch: Partial<CodeWatchPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, CODE_WATCH_KEY, patch, codeWatchCache);
}

const highRiskCache = new Map<string, { value: HighRiskPrefs; expiresAt: number }>();

/**
 * invariant: read by the agents worker each time a batch is staged and by
 * a code chat's turn at its start; the Preferences page and the route
 * that saves pass `fresh`.
 *
 * security: never fails loudly: a database problem reads as the default,
 * which for agents leaves the organization's locked list in charge and
 * for code spaces asks before everything but the checkout's own work.
 */
export async function getHighRiskPrefs(
  subject: string,
  kind: HighRiskKind,
  options: { fresh?: boolean } = {}
): Promise<HighRiskPrefs> {
  const key = `${kind}:${cacheKey(subject)}`;
  const cached = highRiskCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, HIGH_RISK_KEYS[kind]),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_HIGH_RISK_PREFS;

  const value = parseHighRiskPrefs(rowResult.val);
  highRiskCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

/** invariant: answers what was stored, as parsed. */
export async function setHighRiskPrefs(
  subject: string,
  kind: HighRiskKind,
  prefs: HighRiskPrefs
): Promise<Result<HighRiskPrefs, 'DB_ERROR'>> {
  const value = parseHighRiskPrefs(prefs);
  const written = await wrapAsync(
    () => getDataStore().userPreferences.set(subject, HIGH_RISK_KEYS[kind], { ...value }),
    'DB_ERROR' as const
  );
  if (!written.ok) return written;
  highRiskCache.delete(`${kind}:${cacheKey(subject)}`);
  return ok(value);
}
