/**
 * @renkei/user-prefs — per-person settings, the scope this app was missing.
 *
 * Deliberately the shape of `@renkei/settings` one scope down: a key/value
 * table with JSON values, projected into a typed interface with explicit
 * defaults and a short cache. Adding a preference is a field and a default,
 * never DDL, and nobody has to learn a second way to do it.
 *
 * A package rather than a module in `apps/web` because BOTH sides need it:
 * the preferences page writes it, and the agents worker reads it to decide
 * whether a notification is worth writing at all. The worker cannot import
 * from `apps/web`.
 *
 * The shape and the rules live in `prefs.ts`, which touches no database.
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
  SUGGESTIONS_KEY,
  DEFAULT_SUGGESTION_PREFS,
  parseSuggestionPrefs,
  type SuggestionPrefs,
  DEFAULT_CHAT_ARCHIVE_PREFS,
  parseChatArchivePrefs,
  type ChatArchivePrefs,
  CODE_WATCH_KEY,
  DEFAULT_CODE_WATCH_PREFS,
  parseCodeWatchPrefs,
  type CodeWatchPrefs,
  CODE_EDITOR_KEY,
  DEFAULT_CODE_EDITOR_PREFS,
  parseCodeEditorPrefs,
  type CodeEditorPrefs,
  ACCOUNT_KEY,
  DEFAULT_ACCOUNT_PREFS,
  parseAccountPrefs,
  type AccountPrefs,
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
  DEFAULT_ORG_APP_THEMES,
  parseOrgAppThemes,
  type OrgAppThemes,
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
 * Merge some fields into one of this person's preference documents (one
 * atomic write in the store: named fields replace theirs, the rest stay),
 * then forget the cached copy. Idempotent, and two patches of different
 * fields made at once both land.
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
 * One person's notification preferences, defaults filled in.
 *
 * Cached briefly, for the caller that reads this on a hot path: the worker,
 * once per run. `fresh` skips the cache, and any surface a person can SAVE
 * from must pass it. The setter does invalidate, but Next renders server
 * components and route handlers from separate module graphs, so a page can
 * hold a cache the route that just wrote never touched — and "save, reload,
 * your change is gone for a minute" is how a settings page teaches people
 * to distrust it.
 *
 * Never fails loudly: a database problem yields the defaults, because the
 * alternative — refusing to write a notification because a preference row
 * could not be read — loses the notification for good.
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

/** Change some of this person's notification preferences: the fields given, nothing else (see mergePrefs). */
export async function patchNotificationPrefs(
  subject: string,
  patch: Partial<NotificationPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, NOTIFICATIONS_KEY, patch, cache);
}

const connectorCache = new Map<string, { value: ConnectorPrefs; expiresAt: number }>();

/**
 * The connectors a person added to their own connectors page.
 *
 * Same cache and `fresh` discipline as the notification preferences: the
 * connectors page renders from a server component and saves through a route
 * handler, two module graphs, so the page must read fresh or a just-added
 * card would vanish on reload for up to a minute. Never fails loudly — a
 * database problem shows the person nothing added, which the page then
 * fills from what they have actually connected.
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

/** Replace this person's connector selections wholesale. */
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
 * Which look this person's UI renders in.
 *
 * Same cache and `fresh` discipline as the other two: the preferences page
 * must read fresh (a change some other tab just saved should show up here
 * immediately) while the theme script that runs on every page load is fine
 * with up to a minute's staleness. Never fails loudly — a database problem
 * falls back to 'auto', which is what an unset preference means anyway.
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

/** Change some of this person's theme: the fields given, nothing else (see mergePrefs). */
export async function patchThemePrefs(
  subject: string,
  patch: Partial<ThemePrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, THEME_KEY, patch, themeCache);
}

/** The org setting the organization's code themes are kept under (migration 209 seeds it). */
const ORG_CODE_THEMES_KEY = 'code_themes';

let orgCodeThemesCache: { value: OrgCodeThemes; expiresAt: number } | null = null;

/**
 * The organization's code themes and its default for each scheme
 * (code-themes.ts). Kept here rather than in @renkei/settings because a
 * person's pick is resolved against it and the two are read together.
 * Cached as the organization's other configuration is (`configCacheTtlMs`).
 * Never fails loudly: a setting that was never written, or a database that
 * cannot answer, reads as the built-in pair — the only two cases in which
 * the built-in colours are what is drawn.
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

/** Replace the organization's code themes and defaults with what an administrator saved. */
export async function setOrgCodeThemes(value: OrgCodeThemes): Promise<Result<void, 'DB_ERROR'>> {
  const written = await wrapAsync(
    () => getDataStore().settings.set(ORG_CODE_THEMES_KEY, value),
    'DB_ERROR' as const
  );
  if (!written.ok) return written;
  orgCodeThemesCache = null;
  return ok();
}

/** The org setting the organization's app themes are kept under (migration 254 seeds it). */
const ORG_APP_THEMES_KEY = 'app_themes';

let orgAppThemesCache: { value: OrgAppThemes; expiresAt: number } | null = null;

/**
 * The organization's app themes and which is its default (app-themes.ts).
 * Kept here beside the code themes for the same reason: a person's pick
 * is resolved against it and the two are read together. Cached as the
 * organization's other configuration is. Never fails loudly: a setting
 * that was never written, or a database that cannot answer, reads as no
 * themes, and the app is drawn as its stylesheet draws it.
 */
export async function getOrgAppThemes(options: { fresh?: boolean } = {}): Promise<OrgAppThemes> {
  const cached = orgAppThemesCache;
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;
  const stored = await wrapAsync(
    () => getDataStore().settings.get(ORG_APP_THEMES_KEY),
    'DB_ERROR' as const
  );
  if (!stored.ok) return DEFAULT_ORG_APP_THEMES;
  const value = parseOrgAppThemes(stored.val);
  orgAppThemesCache = { value, expiresAt: Date.now() + configCacheTtlMs(CACHE_TTL_MS) };
  return value;
}

/** Replace the organization's app themes and default with what an administrator saved. */
export async function setOrgAppThemes(value: OrgAppThemes): Promise<Result<void, 'DB_ERROR'>> {
  const written = await wrapAsync(
    () => getDataStore().settings.set(ORG_APP_THEMES_KEY, value),
    'DB_ERROR' as const
  );
  if (!written.ok) return written;
  orgAppThemesCache = null;
  return ok();
}

const voiceCache = new Map<string, { value: VoicePrefs; expiresAt: number }>();

/**
 * How the chat sounds to this person: voice, pace, whether replies are
 * read aloud unasked. Same cache and `fresh` discipline as the theme —
 * the preferences page and the chat's own voice menu both save it, and
 * the chat page must see that save on its next load. Never fails loudly:
 * a database problem reads as the defaults, which is silence.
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

/** Change some of this person's voice preferences: the fields given, nothing else (see mergePrefs). */
export async function patchVoicePrefs(
  subject: string,
  patch: Partial<VoicePrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, VOICE_KEY, patch, voiceCache);
}

const imageCache = new Map<string, { value: ImagePrefs; expiresAt: number }>();

/**
 * Which image model this person's chats draw with. Same cache and `fresh`
 * discipline as the voice preferences: the chat reads it per turn and can
 * live with a minute's staleness, the preferences page that saves it must
 * pass `fresh`. Never fails loudly: a database problem reads as "no
 * preference", which is the org's first image model.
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

/** Change some of this person's image preference: the fields given, nothing else (see mergePrefs). */
export async function patchImagePrefs(
  subject: string,
  patch: Partial<ImagePrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, IMAGE_KEY, patch, imageCache);
}

const chatModelCache = new Map<string, { value: ChatModelPrefs; expiresAt: number }>();

/**
 * Which model this person's new chats start on. Same cache and `fresh`
 * discipline as the image preference: a new chat can live with a minute's
 * staleness, the preferences page that saves it must pass `fresh`. Never
 * fails loudly: a database problem reads as "no preference", which is the
 * organization's default.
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

/** Change this person's chat model preference: the fields given, nothing else (see mergePrefs). */
export async function patchChatModelPrefs(
  subject: string,
  patch: Partial<ChatModelPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, CHAT_MODEL_KEY, patch, chatModelCache);
}

/**
 * Everyone whose preferred chat model is this one, by subject: who a
 * model's removal leaves without their pick.
 */
export async function subjectsPreferringChatModel(modelId: string): Promise<string[]> {
  const rows = await getDataStore().userPreferences.listByKey(CHAT_MODEL_KEY);
  return rows
    .filter((row) => parseChatModelPrefs(row.value).modelId === modelId.toLowerCase())
    .map((row) => row.subject);
}

const codeModelCache = new Map<string, { value: CodeModelPrefs; expiresAt: number }>();

/**
 * Which model this person's new chats in a code space start on. Same
 * cache and `fresh` discipline as the chat model preference. Never fails
 * loudly: a database problem reads as "no preference", which is the
 * person's preferred chat model, else the organization's default.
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

/** Change this person's code space model preference: the fields given, nothing else (see mergePrefs). */
export async function patchCodeModelPrefs(
  subject: string,
  patch: Partial<CodeModelPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, CODE_MODEL_KEY, patch, codeModelCache);
}

/**
 * Everyone whose preferred code space model is this one, by subject:
 * who a model's removal leaves without their pick.
 */
export async function subjectsPreferringCodeModel(modelId: string): Promise<string[]> {
  const rows = await getDataStore().userPreferences.listByKey(CODE_MODEL_KEY);
  return rows
    .filter((row) => parseCodeModelPrefs(row.value).modelId === modelId.toLowerCase())
    .map((row) => row.subject);
}

const coachMarkCache = new Map<string, { value: CoachMarkPrefs; expiresAt: number }>();

/**
 * Whether tours may start unasked for this person. Same cache and `fresh`
 * discipline as the theme: the tenant layout reads it on every page and
 * can live with a minute's staleness, while the Tutorials page — where it
 * is switched — must read fresh. Never fails loudly: a database problem
 * reads as the default, which is on.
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

/** Change some of this person's tour preference: the fields given, nothing else (see mergePrefs). */
export async function patchCoachMarkPrefs(
  subject: string,
  patch: Partial<CoachMarkPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, COACH_MARKS_KEY, patch, coachMarkCache);
}

const suggestionCache = new Map<string, { value: SuggestionPrefs; expiresAt: number }>();

/**
 * Whether this person's chats suggest prompts. Same cache and `fresh`
 * discipline as the image preference. Never fails loudly: a database
 * problem reads as the default, on.
 */
export async function getSuggestionPrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<SuggestionPrefs> {
  const key = cacheKey(subject);
  const cached = suggestionCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, SUGGESTIONS_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_SUGGESTION_PREFS;

  const value = parseSuggestionPrefs(rowResult.val);
  suggestionCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

/** Change this person's suggestion preference: the fields given, nothing else (see mergePrefs). */
export async function patchSuggestionPrefs(
  subject: string,
  patch: Partial<SuggestionPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, SUGGESTIONS_KEY, patch, suggestionCache);
}

const chatArchiveCache = new Map<string, { value: ChatArchivePrefs; expiresAt: number }>();

/**
 * How long this person's chats may sit untouched before they are archived.
 * Same cache and `fresh` discipline as the image preference: the preferences
 * page that saves it passes `fresh`. Never fails loudly: a database problem
 * reads as "never archive", which is the default.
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

/** Change some of this person's chat archive preference: the fields given, nothing else (see mergePrefs). */
export async function patchChatArchivePrefs(
  subject: string,
  patch: Partial<ChatArchivePrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, CHAT_ARCHIVE_KEY, patch, chatArchiveCache);
}

const briefingCache = new Map<string, { value: BriefingPrefs; expiresAt: number }>();

/**
 * Whether this person gets a Home briefing, at which two times of day, and
 * which connectors they left out of it. Same cache and `fresh` discipline
 * as the others. Never fails loudly: a database problem reads as the
 * defaults.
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

/** Change some of this person's briefing preference: the fields given, nothing else (see mergePrefs). */
export async function patchBriefingPrefs(
  subject: string,
  patch: Partial<BriefingPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, BRIEFING_KEY, patch, briefingCache);
}

const accountCache = new Map<string, { value: AccountPrefs; expiresAt: number }>();

/**
 * What the person chose about themselves: their time zone. Same cache and
 * `fresh` discipline as the others. Never fails loudly: a database problem
 * reads as the defaults.
 */
export async function getAccountPrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<AccountPrefs> {
  const key = cacheKey(subject);
  const cached = accountCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, ACCOUNT_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_ACCOUNT_PREFS;

  const value = parseAccountPrefs(rowResult.val);
  accountCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

/** Change some of this person's account preference: the fields given, nothing else (see mergePrefs). */
export async function patchAccountPrefs(
  subject: string,
  patch: Partial<AccountPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, ACCOUNT_KEY, patch, accountCache);
}

/**
 * The person's briefing preferences with `timeZone` the zone they are to be
 * read in: the one they chose, else the one their browser last said. What
 * schedules, writes or shows a briefing reads these. `seenTimeZone` is what
 * their browser last said, whatever they chose: where they are now.
 */
export async function getZonedBriefingPrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<BriefingPrefs & { seenTimeZone: string | null }> {
  const [prefs, account] = await Promise.all([
    getBriefingPrefs(subject, options),
    getAccountPrefs(subject, options),
  ]);
  return {
    ...prefs,
    timeZone: account.timeZone ?? prefs.timeZone,
    seenTimeZone: prefs.timeZone,
  };
}

/** The person's time zone where no browser is there to ask; null when it is not known. */
export async function getPersonTimeZone(subject: string): Promise<string | null> {
  return (await getZonedBriefingPrefs(subject)).timeZone;
}

const codeWatchCache = new Map<string, { value: CodeWatchPrefs; expiresAt: number }>();

/**
 * Whether this person's code chats watch the pull requests they open, and
 * whether they may fix a failing pipeline unasked. Same cache and `fresh`
 * discipline as the others. Never fails loudly: a database problem reads
 * as the defaults (watch, do not fix).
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

/** Change some of this person's pull request watching preference: the fields given, nothing else (see mergePrefs). */
export async function patchCodeWatchPrefs(
  subject: string,
  patch: Partial<CodeWatchPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, CODE_WATCH_KEY, patch, codeWatchCache);
}

const codeEditorCache = new Map<string, { value: CodeEditorPrefs; expiresAt: number }>();

/** How the code pane behaves for this person. Same cache, `fresh` and fallback as the others. */
export async function getCodeEditorPrefs(
  subject: string,
  options: { fresh?: boolean } = {}
): Promise<CodeEditorPrefs> {
  const key = cacheKey(subject);
  const cached = codeEditorCache.get(key);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) return cached.value;

  const rowResult = await wrapAsync(
    () => getDataStore().userPreferences.get(subject, CODE_EDITOR_KEY),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return DEFAULT_CODE_EDITOR_PREFS;

  const value = parseCodeEditorPrefs(rowResult.val);
  codeEditorCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

/** Change some of this person's code pane preference: the fields given, nothing else (see mergePrefs). */
export async function patchCodeEditorPrefs(
  subject: string,
  patch: Partial<CodeEditorPrefs>
): Promise<Result<void, 'DB_ERROR'>> {
  return mergePrefs(subject, CODE_EDITOR_KEY, patch, codeEditorCache);
}

const highRiskCache = new Map<string, { value: HighRiskPrefs; expiresAt: number }>();

/**
 * One of this person's high-risk lists (high-risk.ts). Read by the agents
 * worker each time a batch is staged and by a code chat's turn at its
 * start; the Preferences page and the route that saves pass `fresh`.
 * Never fails loudly: a database problem reads as the default, which for
 * agents leaves the organization's locked list in charge and for code
 * spaces asks before everything but the checkout's own work.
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

/** Replace one of this person's high-risk lists wholesale; what was stored, as parsed. */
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
