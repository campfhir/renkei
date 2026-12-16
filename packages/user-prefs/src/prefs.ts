/**
 * why: split from the accessors so this half stays pure. The preferences
 * page renders it in the browser, the worker consults it before writing a
 * row, and a test can exercise the precedence table without a Postgres
 * client being pulled in behind it.
 */

/** invariant: one key per preference namespace. Add a namespace, not a column. */
export const NOTIFICATIONS_KEY = 'notifications';

export type ToastCorner = 'bottom-left' | 'bottom-right';

/**
 * why: the categories come from the acts themselves (@renkei/tool-outcomes).
 * Defining them twice would eventually mean a switch for a category nothing
 * emits, or a category with no switch.
 */
export { ACT_CATEGORIES, type ActCategory } from '@renkei/tool-outcomes';

import {
  parseCodeThemeList,
  parseCodeThemeRef,
  parseCodeThemeRules,
  type ImportedCodeTheme,
  type CodeThemeRule,
} from './code-themes';

/** why: code themes are part of the theme preferences; one import serves a page that needs both. */
export * from './code-themes';

/**
 * invariant: `app` is the in-app feed, and the push it triggers while Renkei
 * is closed.
 */
export interface DeliveryPrefs {
  app: boolean;
  email: boolean;
  webex: boolean;
}

/**
 * why: no `app` switch. The run is parked behind the approval or question
 * card, so there is nothing to turn off, only whether it also reaches you
 * by email or WebEx while it waits.
 */
export interface PauseDeliveryPrefs {
  email: boolean;
  webex: boolean;
}

/**
 * why: `acts` is excluded. Connector × category × channel × agent is a size
 * no table could stay scannable at.
 */
export interface AgentNotificationOverride {
  runStarted?: DeliveryPrefs;
  runFinished?: DeliveryPrefs;
  runFailed?: DeliveryPrefs;
  agentEditedByOthers?: DeliveryPrefs;
  approvalNeeded?: PauseDeliveryPrefs;
  questionAsked?: PauseDeliveryPrefs;
}

export type OverridableEvent = keyof AgentNotificationOverride;

export interface NotificationPrefs {
  /**
   * why: off by default. An agent starting is the most frequent thing that
   * happens and the least informative, and defaulting it on would teach
   * people to ignore the whole feed in week one.
   */
  runStarted: DeliveryPrefs;
  runFinished: DeliveryPrefs;
  runFailed: DeliveryPrefs;
  /**
   * invariant: someone the agent was shared with saved a change to it, and
   * the owner hears about it. The audit trail records the edit either way;
   * this switch only controls the notification.
   */
  agentEditedByOthers: DeliveryPrefs;
  approvalNeeded: PauseDeliveryPrefs;
  questionAsked: PauseDeliveryPrefs;
  /**
   * invariant: addressed to the batch's owner; for a scheduled batch,
   * whoever owns the schedule. Not per-agent overridable: a batch has no
   * agent.
   */
  batchStarted: DeliveryPrefs;
  batchFinished: DeliveryPrefs;
  batchFailed: DeliveryPrefs;
  /**
   * invariant: a Microsoft Fabric definition the person asked for (a
   * notebook's or a pipeline's) arrived, or failed, after they left the page
   * that was waiting for it. Never sent while that page is open: it shows
   * the arrival itself.
   */
  fabricDefinitionReady: DeliveryPrefs;
  /**
   * invariant: deployments and application health are for the code spaces a
   * person owns or was given, and are sent only to someone with a Bitbucket
   * or GitHub connection.
   *
   * why: on by default for what needs someone (a deploy that failed, an
   * application that stopped checking in, said it was stopping, or reports
   * a problem) and off for the rest.
   */
  deploymentFailed: DeliveryPrefs;
  deploymentSucceeded: DeliveryPrefs;
  /** invariant: three check-ins missed in a row. */
  appFailed: DeliveryPrefs;
  /** invariant: it said it was stopping, and has not checked in since. */
  appStopped: DeliveryPrefs;
  /** invariant: it checked in as `error` or `degraded`. */
  appUnhealthy: DeliveryPrefs;
  /** invariant: a check-in is overdue, so it is potentially failing. */
  appLate: DeliveryPrefs;
  /** invariant: healthy again after any of the above. */
  appRecovered: DeliveryPrefs;
  /** why: not per-agent overridable, since a chat has no agent. */
  chatShared: DeliveryPrefs;
  agentShared: DeliveryPrefs;
  /**
   * invariant: a desktop pop-up when an agent's reply lands in one of your
   * chats while this tab is not the one in front.
   *
   * why: the in-app feed and the pop-up pile already cover a tab that is in
   * front (see the focus check in `apps/web/public/sw.js`), so this is reach
   * only, the role `sendPush` plays for every other event. Email and WebEx
   * make no sense for a single chat reply, so this is a plain switch rather
   * than a three-channel triple.
   */
  chatReplyDesktop: boolean;
  /**
   * invariant: where a click on a system notification (the OS banner
   * `sendPush` raises) lands when it is about something that lives in
   * another application, such as a Jira issue or a WebEx space. On, that
   * application; off, Renkei's own notifications page, from which the link
   * is one tap away. Either way the click marks the notification read. A
   * notification about something inside Renkei (a chat reply, a permission
   * a chat is waiting on) opens that thing in Renkei regardless.
   */
  openInSourceApp: boolean;
  /**
   * invariant: connector → category → delivery. Absent means the category
   * default for `app`, off for `email`/`webex`.
   *
   * why: category, not per-act. An act-by-act grid times three channels was
   * tried and does not survive eleven connectors and a couple hundred acts
   * between them.
   */
  acts: Record<string, Record<string, DeliveryPrefs>>;
  /**
   * invariant: agentId → the events this agent overrides. An override fills
   * in from, and is read alongside, the general preferences rather than
   * replacing them (see `effectiveDelivery`/`effectivePauseDelivery`).
   */
  agentOverrides: Record<string, AgentNotificationOverride>;
  /** invariant: off stops the pop-ups in the corner only; the notifications page always fills. */
  toastsEnabled: boolean;
  toastCorner: ToastCorner;
}

/*
  why: native browser notifications (the OS banner for a background tab) are
  not in here. `Notification.permission` is per origin and per browser:
  granting it on a laptop says nothing about a phone, and a synced "on" from
  the database would claim a state that browser has never agreed to. That
  preference lives in the browser's own localStorage instead
  (apps/web/lib/desktop-notifications-storage.ts), scoped by tenant.
*/

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  // why: app defaults match the old plain booleans. Email and WebEx start
  // off for everyone until turned on.
  runStarted: { app: false, email: false, webex: false },
  runFinished: { app: true, email: false, webex: false },
  runFailed: { app: true, email: false, webex: false },
  agentEditedByOthers: { app: true, email: false, webex: false },
  // why: off until turned on by hand. An approval or question already shows
  // in the app regardless, so this is purely "also page me".
  approvalNeeded: { email: false, webex: false },
  questionAsked: { email: false, webex: false },
  batchStarted: { app: false, email: false, webex: false },
  batchFinished: { app: true, email: false, webex: false },
  batchFailed: { app: true, email: false, webex: false },
  fabricDefinitionReady: { app: true, email: false, webex: false },
  deploymentFailed: { app: true, email: false, webex: false },
  deploymentSucceeded: { app: false, email: false, webex: false },
  appFailed: { app: true, email: false, webex: false },
  appStopped: { app: true, email: false, webex: false },
  appUnhealthy: { app: true, email: false, webex: false },
  appLate: { app: false, email: false, webex: false },
  appRecovered: { app: false, email: false, webex: false },
  chatShared: { app: true, email: false, webex: false },
  agentShared: { app: true, email: false, webex: false },
  chatReplyDesktop: false,
  openInSourceApp: true,
  acts: {},
  agentOverrides: {},
  toastsEnabled: true,
  toastCorner: 'bottom-right',
};

/**
 * invariant: the App channel's default only. Email and WebEx start off for
 * every category, every connector, until someone turns one on.
 *
 * why: 'other' is off even on App. It is the uncurated majority, every act
 * tool with no declared outcome, and defaulting it on would bury the five
 * categories that carry a real sentence under a hundred that say "ran a
 * tool".
 */
export function defaultForCategory(category: string): boolean {
  return category !== 'other';
}

function defaultDelivery(category: string): DeliveryPrefs {
  return { app: defaultForCategory(category), email: false, webex: false };
}

export function deliveryForCategory(
  prefs: NotificationPrefs,
  connector: string | null,
  category: string
): DeliveryPrefs {
  const stored = connector ? prefs.acts[connector]?.[category] : undefined;
  return stored ?? defaultDelivery(category);
}

export function wantsAct(
  prefs: NotificationPrefs,
  connector: string | null,
  category: string,
  channel: keyof DeliveryPrefs = 'app'
): boolean {
  return deliveryForCategory(prefs, connector, category)[channel];
}

/**
 * invariant: no `agentId` (a run whose agent was deleted mid-flight, a path
 * with no agent context at all) and no override both mean the general
 * preference.
 */
export function effectiveDelivery(
  prefs: NotificationPrefs,
  agentId: string | null | undefined,
  key: 'runStarted' | 'runFinished' | 'runFailed' | 'agentEditedByOthers'
): DeliveryPrefs {
  const override = agentId ? prefs.agentOverrides[agentId]?.[key] : undefined;
  return override ?? prefs[key];
}

/** invariant: in the order a preferences page lists them. */
export const BATCH_EVENTS = ['batchStarted', 'batchFinished', 'batchFailed'] as const;
export type BatchEvent = (typeof BATCH_EVENTS)[number];

/**
 * why: 'partial' counts as finished, not failed. The batch did its job for
 * most of its items, and the failed count is in the notification either way.
 */
export function batchEventForStatus(status: string): 'batchFinished' | 'batchFailed' {
  return status === 'failed' ? 'batchFailed' : 'batchFinished';
}

export function effectivePauseDelivery(
  prefs: NotificationPrefs,
  agentId: string | null | undefined,
  key: 'approvalNeeded' | 'questionAsked'
): PauseDeliveryPrefs {
  const override = agentId ? prefs.agentOverrides[agentId]?.[key] : undefined;
  return override ?? prefs[key];
}

function boolOr(current: unknown, fallback: boolean): boolean {
  return typeof current === 'boolean' ? current : fallback;
}

/**
 * why: a bare boolean is accepted as the App channel alone.
 * `runStarted`/`runFinished`/`runFailed`/`agentEditedByOthers` and every
 * `acts[connector][category]` entry were plain booleans before this shape
 * existed, so a person's saved "off" from then must still read as off, not
 * reset to the default.
 */
function deliveryPrefs(current: unknown, fallback: DeliveryPrefs): DeliveryPrefs {
  if (typeof current === 'boolean') return { ...fallback, app: current };
  if (typeof current !== 'object' || current === null || Array.isArray(current)) return fallback;
  const raw: Record<string, unknown> = { ...current };
  return {
    app: boolOr(raw.app, fallback.app),
    email: boolOr(raw.email, fallback.email),
    webex: boolOr(raw.webex, fallback.webex),
  };
}

function pauseDeliveryPrefs(current: unknown, fallback: PauseDeliveryPrefs): PauseDeliveryPrefs {
  if (typeof current !== 'object' || current === null || Array.isArray(current)) return fallback;
  const raw: Record<string, unknown> = { ...current };
  return {
    email: boolOr(raw.email, fallback.email),
    webex: boolOr(raw.webex, fallback.webex),
  };
}

function actsMap(current: unknown): Record<string, Record<string, DeliveryPrefs>> {
  if (typeof current !== 'object' || current === null || Array.isArray(current)) return {};
  const out: Record<string, Record<string, DeliveryPrefs>> = {};
  for (const [connector, categories] of Object.entries(current)) {
    if (typeof categories !== 'object' || categories === null || Array.isArray(categories)) {
      continue;
    }
    const inner: Record<string, DeliveryPrefs> = {};
    for (const [category, entry] of Object.entries(categories)) {
      // why: a boolean is the pre-migration shape (see deliveryPrefs) and a
      // real choice someone made, so it is kept. Anything else that is not a
      // valid triple was never a real choice, and defaulting it would invent
      // a preference nobody set.
      const isBoolean = typeof entry === 'boolean';
      if (!isBoolean && (typeof entry !== 'object' || entry === null || Array.isArray(entry))) {
        continue;
      }
      inner[category] = deliveryPrefs(entry, defaultDelivery(category));
    }
    if (Object.keys(inner).length > 0) out[connector] = inner;
  }
  return out;
}

function agentOverrideOf(entry: unknown): AgentNotificationOverride | null {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
  const raw: Record<string, unknown> = { ...entry };
  const out: AgentNotificationOverride = {};
  for (const key of ['runStarted', 'runFinished', 'runFailed', 'agentEditedByOthers'] as const) {
    const value = raw[key];
    const isBoolean = typeof value === 'boolean';
    if (isBoolean || (typeof value === 'object' && value !== null && !Array.isArray(value))) {
      out[key] = deliveryPrefs(value, DEFAULT_NOTIFICATION_PREFS[key]);
    }
  }
  for (const key of ['approvalNeeded', 'questionAsked'] as const) {
    const value = raw[key];
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      out[key] = pauseDeliveryPrefs(value, DEFAULT_NOTIFICATION_PREFS[key]);
    }
  }
  // why: an override with nothing valid in it is not an override at all.
  return Object.keys(out).length > 0 ? out : null;
}

function agentOverridesMap(current: unknown): Record<string, AgentNotificationOverride> {
  if (typeof current !== 'object' || current === null || Array.isArray(current)) return {};
  const out: Record<string, AgentNotificationOverride> = {};
  for (const [agentId, entry] of Object.entries(current)) {
    const parsed = agentOverrideOf(entry);
    if (parsed) out[agentId] = parsed;
  }
  return out;
}

export function parseNotificationPrefs(stored: unknown): NotificationPrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_NOTIFICATION_PREFS;
  }
  const raw: Record<string, unknown> = { ...stored };
  const corner = raw.toastCorner === 'bottom-left' ? 'bottom-left' : 'bottom-right';
  return {
    runStarted: deliveryPrefs(raw.runStarted, DEFAULT_NOTIFICATION_PREFS.runStarted),
    runFinished: deliveryPrefs(raw.runFinished, DEFAULT_NOTIFICATION_PREFS.runFinished),
    runFailed: deliveryPrefs(raw.runFailed, DEFAULT_NOTIFICATION_PREFS.runFailed),
    agentEditedByOthers: deliveryPrefs(
      raw.agentEditedByOthers,
      DEFAULT_NOTIFICATION_PREFS.agentEditedByOthers
    ),
    approvalNeeded: pauseDeliveryPrefs(
      raw.approvalNeeded,
      DEFAULT_NOTIFICATION_PREFS.approvalNeeded
    ),
    questionAsked: pauseDeliveryPrefs(raw.questionAsked, DEFAULT_NOTIFICATION_PREFS.questionAsked),
    batchStarted: deliveryPrefs(raw.batchStarted, DEFAULT_NOTIFICATION_PREFS.batchStarted),
    batchFinished: deliveryPrefs(raw.batchFinished, DEFAULT_NOTIFICATION_PREFS.batchFinished),
    batchFailed: deliveryPrefs(raw.batchFailed, DEFAULT_NOTIFICATION_PREFS.batchFailed),
    fabricDefinitionReady: deliveryPrefs(
      raw.fabricDefinitionReady,
      DEFAULT_NOTIFICATION_PREFS.fabricDefinitionReady
    ),
    deploymentFailed: deliveryPrefs(
      raw.deploymentFailed,
      DEFAULT_NOTIFICATION_PREFS.deploymentFailed
    ),
    deploymentSucceeded: deliveryPrefs(
      raw.deploymentSucceeded,
      DEFAULT_NOTIFICATION_PREFS.deploymentSucceeded
    ),
    appFailed: deliveryPrefs(raw.appFailed, DEFAULT_NOTIFICATION_PREFS.appFailed),
    appStopped: deliveryPrefs(raw.appStopped, DEFAULT_NOTIFICATION_PREFS.appStopped),
    appUnhealthy: deliveryPrefs(raw.appUnhealthy, DEFAULT_NOTIFICATION_PREFS.appUnhealthy),
    appLate: deliveryPrefs(raw.appLate, DEFAULT_NOTIFICATION_PREFS.appLate),
    appRecovered: deliveryPrefs(raw.appRecovered, DEFAULT_NOTIFICATION_PREFS.appRecovered),
    chatShared: deliveryPrefs(raw.chatShared, DEFAULT_NOTIFICATION_PREFS.chatShared),
    agentShared: deliveryPrefs(raw.agentShared, DEFAULT_NOTIFICATION_PREFS.agentShared),
    chatReplyDesktop: boolOr(raw.chatReplyDesktop, DEFAULT_NOTIFICATION_PREFS.chatReplyDesktop),
    openInSourceApp: boolOr(raw.openInSourceApp, DEFAULT_NOTIFICATION_PREFS.openInSourceApp),
    acts: actsMap(raw.acts),
    agentOverrides: agentOverridesMap(raw.agentOverrides),
    toastsEnabled: boolOr(raw.toastsEnabled, DEFAULT_NOTIFICATION_PREFS.toastsEnabled),
    toastCorner: corner,
  };
}

export type PrefsPatch<T> = { ok: true; patch: Partial<T> } | { ok: false; error: string };

/**
 * why: a field the document does not have is refused rather than dropped,
 * and so is an empty patch. Either is a caller's mistake, and silently
 * saving nothing would look like success.
 */
function parsePrefsPatch<T extends object>(
  raw: unknown,
  defaults: T,
  parse: (stored: unknown) => T,
  noun: string
): PrefsPatch<T> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: `Expected an object of ${noun}s.` };
  }
  const keys = Object.keys(raw);
  if (keys.length === 0) return { ok: false, error: 'Nothing to change.' };
  const known = (key: string) => Object.prototype.hasOwnProperty.call(defaults, key);
  const unknown = keys.filter((key) => !known(key));
  if (unknown.length > 0) return { ok: false, error: `Not a ${noun}: ${unknown.join(', ')}.` };
  const parsed = parse(raw);
  const patch: Partial<T> = {};
  for (const key of keys) Object.assign(patch, { [key]: Reflect.get(parsed, key) });
  return { ok: true, patch };
}

export function parseNotificationPatch(raw: unknown): PrefsPatch<NotificationPrefs> {
  return parsePrefsPatch(
    raw,
    DEFAULT_NOTIFICATION_PREFS,
    parseNotificationPrefs,
    'notification preference'
  );
}

/**
 * why: a second key rather than a field on the notification preferences.
 * They are read on different pages by different code, and one growing JSON
 * blob would mean the notification worker parsing catalog choices it has no
 * use for.
 */
export const CONNECTORS_KEY = 'connectors';

export interface ConnectorPrefs {
  /**
   * invariant: capability keys, and a layout preference only. It never
   * widens or narrows which tools register (that is provisioning and org
   * policy), so a person who connected something without adding it keeps
   * their tools, and the page shows the card anyway (added ∪ connected).
   */
  added: string[];
}

export const DEFAULT_CONNECTOR_PREFS: ConnectorPrefs = { added: [] };

export function parseConnectorPrefs(stored: unknown): ConnectorPrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_CONNECTOR_PREFS;
  }
  const raw: Record<string, unknown> = { ...stored };
  if (!Array.isArray(raw.added)) return DEFAULT_CONNECTOR_PREFS;
  const added = [
    ...new Set(
      raw.added.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
    ),
  ];
  return { added };
}

/**
 * why: its own key for the same reason as CONNECTORS_KEY. The theme script
 * that runs before first paint reads it, and has no use for the other
 * preferences.
 */
export const THEME_KEY = 'theme';

/**
 * invariant: 'auto' follows the browser's `prefers-color-scheme` and updates
 * live if it changes (a laptop's scheduled night mode, say); 'light'/'dark'
 * pin the UI regardless of the system setting.
 */
export type ThemeMode = 'auto' | 'light' | 'dark';

export interface ThemePrefs {
  mode: ThemeMode;
  /**
   * why: off by default. A fenced code block is already legible without a
   * gutter, and on for everyone would print a column of digits across every
   * short snippet.
   *
   * invariant: the gutter is pure CSS (a counter, incremented per line), not
   * text in the markup, so it is never copied with a block's code. See
   * apps/web/app/(app)/chat/_components/markdown.tsx.
   */
  codeLineNumbers: boolean;
  codeThemes: ImportedCodeTheme[];
  /**
   * invariant: `builtin:<id>` for a predefined theme, `org:<id>` for one of
   * the organization's, `own:<id>` for one of `codeThemes`. Null follows the
   * organization's default for that scheme, as does a pick whose theme has
   * since been deleted.
   */
  lightCodeTheme: string | null;
  darkCodeTheme: string | null;
  /**
   * invariant: each theme is named as a pick is. The organization's rules
   * apply where these say nothing.
   */
  codeThemeRules: CodeThemeRule[];
}

export const DEFAULT_THEME_PREFS: ThemePrefs = {
  mode: 'auto',
  codeLineNumbers: false,
  codeThemes: [],
  lightCodeTheme: null,
  darkCodeTheme: null,
  codeThemeRules: [],
};

export function parseThemePrefs(stored: unknown): ThemePrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_THEME_PREFS;
  }
  const raw: Record<string, unknown> = { ...stored };
  const mode = raw.mode === 'light' || raw.mode === 'dark' ? raw.mode : 'auto';
  return {
    mode,
    codeLineNumbers: boolOr(raw.codeLineNumbers, DEFAULT_THEME_PREFS.codeLineNumbers),
    codeThemes: parseCodeThemeList(raw.codeThemes),
    lightCodeTheme: parseCodeThemeRef(raw.lightCodeTheme),
    darkCodeTheme: parseCodeThemeRef(raw.darkCodeTheme),
    codeThemeRules: parseCodeThemeRules(raw.codeThemeRules),
  };
}

/**
 * why: its own key, as the others are. The chat page reads it on every load
 * and the preferences page writes it, and neither has any use for the
 * notification grid.
 *
 * invariant: only consulted when the org has a voice service configured.
 * The voice id is the vendor's (`en-US-JennyNeural`) and is checked against
 * the org's live voice list where it is used, never here: a voice the
 * vendor retired falls back to the org default.
 */
export const VOICE_KEY = 'voice';

export interface VoicePrefs {
  /** invariant: a vendor voice id; null means the org's default voice. */
  voice: string | null;
  /** invariant: 1 is the voice's natural pace; kept within 0.5–2. */
  rate: number;
  autoPlay: boolean;
  /**
   * invariant: the language replies are spoken in, and the one voice mode
   * listens for when it is not detecting; null means the org's default.
   */
  locale: string | null;
  /**
   * why: on by default, so nobody has to name their language before they
   * can be understood. Off pins recognition to `locale`, for a vendor or a
   * room where detection misfires.
   */
  detectLanguage: boolean;
  /**
   * invariant: a press starts a recording and a press ends it, instead of
   * the microphone deciding from a pause.
   *
   * why: for people whose pauses mid-thought were being sent as messages,
   * and for noisy rooms.
   */
  pushToTalk: boolean;
  /** invariant: the colour of the assistant's wave, drawn while a reply is read. */
  accent: VoiceAccent;
  /** invariant: the colour of the person's own wave, drawn while listening or dictating. */
  userAccent: VoiceAccent;
}

export const VOICE_ACCENTS = ['rainbow', 'blue', 'violet', 'emerald', 'amber', 'rose'] as const;
export type VoiceAccent = (typeof VOICE_ACCENTS)[number];

export const DEFAULT_VOICE_PREFS: VoicePrefs = {
  voice: null,
  rate: 1,
  autoPlay: false,
  locale: null,
  detectLanguage: true,
  pushToTalk: false,
  accent: 'rainbow',
  userAccent: 'emerald',
};

export const MIN_VOICE_RATE = 0.5;
export const MAX_VOICE_RATE = 2;

function voiceIdOr(value: unknown, fallback: string | null): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed && /^[A-Za-z0-9_-]{1,120}$/.test(trimmed) ? trimmed : fallback;
}

function localeOr(value: unknown, fallback: string | null): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') return fallback;
  const match = /^([A-Za-z]{2,3})[-_]([A-Za-z]{2}|\d{3})$/.exec(value.trim());
  return match ? `${match[1].toLowerCase()}-${match[2].toUpperCase()}` : fallback;
}

function isVoiceAccent(value: unknown): value is VoiceAccent {
  return typeof value === 'string' && VOICE_ACCENTS.some((known) => known === value);
}

function rateOr(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(MAX_VOICE_RATE, Math.max(MIN_VOICE_RATE, Math.round(value * 100) / 100));
}

export function parseVoicePrefs(stored: unknown): VoicePrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_VOICE_PREFS;
  }
  const raw: Record<string, unknown> = { ...stored };
  return {
    voice: voiceIdOr(raw.voice, DEFAULT_VOICE_PREFS.voice),
    rate: rateOr(raw.rate, DEFAULT_VOICE_PREFS.rate),
    autoPlay: boolOr(raw.autoPlay, DEFAULT_VOICE_PREFS.autoPlay),
    locale: localeOr(raw.locale, DEFAULT_VOICE_PREFS.locale),
    detectLanguage: boolOr(raw.detectLanguage, DEFAULT_VOICE_PREFS.detectLanguage),
    pushToTalk: boolOr(raw.pushToTalk, DEFAULT_VOICE_PREFS.pushToTalk),
    accent: isVoiceAccent(raw.accent) ? raw.accent : DEFAULT_VOICE_PREFS.accent,
    userAccent: isVoiceAccent(raw.userAccent) ? raw.userAccent : DEFAULT_VOICE_PREFS.userAccent,
  };
}

/**
 * invariant: a model row id; null means no preference, and the chat takes
 * the org's first image model by name. Checked against the org's live image
 * models where it is used, never here: a model the admin has since disabled
 * or removed falls back to the first, so a stale pick can never block a
 * picture.
 */
export const IMAGE_KEY = 'image';

export interface ImagePrefs {
  modelId: string | null;
}

export const DEFAULT_IMAGE_PREFS: ImagePrefs = { modelId: null };

export function parseImagePrefs(stored: unknown): ImagePrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_IMAGE_PREFS;
  }
  const modelId: unknown = Reflect.get(stored, 'modelId');
  return {
    modelId:
      typeof modelId === 'string' && /^[0-9a-f-]{36}$/i.test(modelId)
        ? modelId.toLowerCase()
        : null,
  };
}

/**
 * invariant: a model row id; null means no preference, and a new chat takes
 * the organization's default. A space with a model of its own (a chat space
 * or a code space) comes first; this is what its chats fall back to.
 * Checked against the org's live chat models where it is used, never here:
 * a model the admin has since disabled falls back to the default.
 */
export const CHAT_MODEL_KEY = 'chat_model';

export interface ChatModelPrefs {
  modelId: string | null;
}

export const DEFAULT_CHAT_MODEL_PREFS: ChatModelPrefs = { modelId: null };

export function parseChatModelPrefs(stored: unknown): ChatModelPrefs {
  return parseImagePrefs(stored);
}

/**
 * invariant: a model row id; null means no preference, and a new chat in a
 * code space takes the person's preferred chat model (CHAT_MODEL_KEY), else
 * the organization's default. A code space with a model of its own comes
 * first. Checked against the org's live chat models where it is used, never
 * here.
 */
export const CODE_MODEL_KEY = 'code_model';

export interface CodeModelPrefs {
  modelId: string | null;
}

export const DEFAULT_CODE_MODEL_PREFS: CodeModelPrefs = { modelId: null };

export function parseCodeModelPrefs(stored: unknown): CodeModelPrefs {
  return parseImagePrefs(stored);
}

/**
 * invariant: off never hides a tour the person starts by hand
 * (apps/web/lib/coach-marks); it only stops tours appearing unasked. Which
 * tours they have seen is not a preference but a record, and lives in
 * `coach_mark_progress`.
 */
export const COACH_MARKS_KEY = 'coach_marks';

export interface CoachMarkPrefs {
  autoStart: boolean;
}

export const DEFAULT_COACH_MARK_PREFS: CoachMarkPrefs = { autoStart: true };

export function parseCoachMarkPrefs(stored: unknown): CoachMarkPrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_COACH_MARK_PREFS;
  }
  const raw: Record<string, unknown> = { ...stored };
  return { autoStart: boolOr(raw.autoStart, DEFAULT_COACH_MARK_PREFS.autoStart) };
}

/**
 * invariant: what a chat in a code space does, unasked, about the pull
 * requests it opens (apps/web/lib/code/pr-tools.ts). Watching subscribes
 * the chat to the pull request's pipeline and says how it ended. Without
 * fixing, a failed pipeline is reported and the chat changes nothing until
 * the person says so; with it, the chat may push a fix to the pull
 * request's own branch. Neither ever merges anything, and what a person
 * tells a chat about one pull request ("watch this one", "leave the
 * pipeline alone here") comes before both.
 */
export const CODE_WATCH_KEY = 'code_watch';

export interface CodeWatchPrefs {
  watchPipelines: boolean;
  fixFailures: boolean;
}

export const DEFAULT_CODE_WATCH_PREFS: CodeWatchPrefs = {
  watchPipelines: true,
  fixFailures: false,
};

export function parseCodeWatchPrefs(stored: unknown): CodeWatchPrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_CODE_WATCH_PREFS;
  }
  const raw: Record<string, unknown> = { ...stored };
  return {
    watchPipelines: boolOr(raw.watchPipelines, DEFAULT_CODE_WATCH_PREFS.watchPipelines),
    fixFailures: boolOr(raw.fixFailures, DEFAULT_CODE_WATCH_PREFS.fixFailures),
  };
}

/**
 * why: off (null) by default. Archiving hides a chat from the list, so it
 * has to be a choice someone makes, not something that happens to them.
 * Archiving is reversible (unarchive brings the chat back with its
 * messages), which is why the sweep can act on it without asking.
 */
export const CHAT_ARCHIVE_KEY = 'chat_archive';

/** invariant: the longest idle period a person can pick, in days; past this, retention decides. */
export const CHAT_ARCHIVE_MAX_DAYS = 3_650;

export interface ChatArchivePrefs {
  /** invariant: days a chat may go untouched before it is archived; null means never. */
  afterDays: number | null;
}

export const DEFAULT_CHAT_ARCHIVE_PREFS: ChatArchivePrefs = { afterDays: null };

export function isChatArchiveDays(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= CHAT_ARCHIVE_MAX_DAYS
  );
}

export function parseChatArchivePrefs(stored: unknown): ChatArchivePrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_CHAT_ARCHIVE_PREFS;
  }
  const days: unknown = Reflect.get(stored, 'afterDays');
  return { afterDays: isChatArchiveDays(days) ? days : null };
}

/**
 * invariant: the org's chat retention is a ceiling. With a retention window
 * set, the person's number is capped at it, so a chat is archived before
 * the org would prune it, never after. Retention of 0 (keep everything)
 * caps nothing.
 *
 * why: read at sweep time, so lowering the org's retention later takes
 * effect without touching anyone's preference.
 */
export function effectiveArchiveDays(
  prefs: ChatArchivePrefs,
  orgRetentionDays: number
): number | null {
  if (prefs.afterDays === null) return null;
  return orgRetentionDays > 0 ? Math.min(prefs.afterDays, orgRetentionDays) : prefs.afterDays;
}

export const BRIEFING_KEY = 'briefing';

const LAST_MINUTE_OF_DAY = 24 * 60 - 1;

export interface BriefingPrefs {
  enabled: boolean;
  /** invariant: minutes after midnight, in `timeZone`. */
  morningAt: number;
  /** invariant: minutes after midnight, in `timeZone`. */
  afternoonAt: number;
  weekdaysOnly: boolean;
  /**
   * invariant: the hours the person is at work, as minutes after midnight
   * in `timeZone`. Home draws their meetings in this stretch of the day,
   * and a briefing is told it is their day.
   */
  activeFrom: number;
  activeTo: number;
  /**
   * invariant: the zone the times are read in. Null until a browser of
   * theirs has said where they are; the organization's zone stands in until
   * then.
   */
  timeZone: string | null;
  /**
   * invariant: capability keys.
   *
   * why: the ones left out rather than the ones included, so a connector
   * added later is in without asking.
   */
  excludedConnectors: string[];
}

export const DEFAULT_BRIEFING_PREFS: BriefingPrefs = {
  enabled: true,
  morningAt: 7 * 60 + 30,
  afternoonAt: 13 * 60,
  weekdaysOnly: true,
  activeFrom: 8 * 60,
  activeTo: 20 * 60,
  timeZone: null,
  excludedConnectors: [],
};

export function isMinuteOfDay(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= LAST_MINUTE_OF_DAY
  );
}

function isZoneName(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function parseBriefingPrefs(stored: unknown): BriefingPrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_BRIEFING_PREFS;
  }
  const raw: Record<string, unknown> = { ...stored };
  const excluded = Array.isArray(raw.excludedConnectors)
    ? raw.excludedConnectors.filter(
        (key): key is string => typeof key === 'string' && key.length > 0
      )
    : [];
  return {
    enabled: boolOr(raw.enabled, DEFAULT_BRIEFING_PREFS.enabled),
    morningAt: isMinuteOfDay(raw.morningAt) ? raw.morningAt : DEFAULT_BRIEFING_PREFS.morningAt,
    afternoonAt: isMinuteOfDay(raw.afternoonAt)
      ? raw.afternoonAt
      : DEFAULT_BRIEFING_PREFS.afternoonAt,
    weekdaysOnly: boolOr(raw.weekdaysOnly, DEFAULT_BRIEFING_PREFS.weekdaysOnly),
    ...(isMinuteOfDay(raw.activeFrom) &&
    isMinuteOfDay(raw.activeTo) &&
    raw.activeFrom < raw.activeTo
      ? { activeFrom: raw.activeFrom, activeTo: raw.activeTo }
      : {
          activeFrom: DEFAULT_BRIEFING_PREFS.activeFrom,
          activeTo: DEFAULT_BRIEFING_PREFS.activeTo,
        }),
    timeZone: isZoneName(raw.timeZone) ? raw.timeZone : null,
    excludedConnectors: [...new Set(excluded)].sort(),
  };
}

/**
 * why: a time that is not a minute of the day, or a zone nobody knows, is
 * refused rather than parsed down to the default. The person would be told
 * it saved and be briefed at some other hour.
 */
export function parseBriefingPatch(raw: unknown): PrefsPatch<BriefingPrefs> {
  const parsed = parsePrefsPatch(
    raw,
    DEFAULT_BRIEFING_PREFS,
    parseBriefingPrefs,
    'briefing preference'
  );
  if (!parsed.ok) return parsed;
  const sent = (key: string): unknown =>
    typeof raw === 'object' && raw !== null ? Reflect.get(raw, key) : undefined;
  for (const key of ['morningAt', 'afternoonAt', 'activeFrom', 'activeTo']) {
    if (key in parsed.patch && !isMinuteOfDay(sent(key))) {
      return { ok: false, error: `briefing.${key} must be minutes after midnight, 0 to 1439` };
    }
  }
  // why: the two ends of the day are saved together or not at all. One
  // alone could land on the wrong side of the one already stored.
  const from = sent('activeFrom');
  const to = sent('activeTo');
  if ('activeFrom' in parsed.patch !== 'activeTo' in parsed.patch) {
    return { ok: false, error: 'briefing.activeFrom and briefing.activeTo are changed together' };
  }
  if (isMinuteOfDay(from) && isMinuteOfDay(to) && from >= to) {
    return { ok: false, error: 'Your day must end after it starts' };
  }
  if ('timeZone' in parsed.patch && sent('timeZone') !== null && !isZoneName(sent('timeZone'))) {
    return { ok: false, error: 'briefing.timeZone must be a time zone name, or null' };
  }
  return parsed;
}

export function parseThemePatch(raw: unknown): PrefsPatch<ThemePrefs> {
  return parsePrefsPatch(raw, DEFAULT_THEME_PREFS, parseThemePrefs, 'theme preference');
}

export function parseVoicePatch(raw: unknown): PrefsPatch<VoicePrefs> {
  return parsePrefsPatch(raw, DEFAULT_VOICE_PREFS, parseVoicePrefs, 'voice preference');
}

export function parseImagePatch(raw: unknown): PrefsPatch<ImagePrefs> {
  return parsePrefsPatch(raw, DEFAULT_IMAGE_PREFS, parseImagePrefs, 'image preference');
}

export function parseChatModelPatch(raw: unknown): PrefsPatch<ChatModelPrefs> {
  return parsePrefsPatch(
    raw,
    DEFAULT_CHAT_MODEL_PREFS,
    parseChatModelPrefs,
    'chat model preference'
  );
}

export function parseCodeModelPatch(raw: unknown): PrefsPatch<CodeModelPrefs> {
  return parsePrefsPatch(
    raw,
    DEFAULT_CODE_MODEL_PREFS,
    parseCodeModelPrefs,
    'code space model preference'
  );
}

export function parseCoachMarkPatch(raw: unknown): PrefsPatch<CoachMarkPrefs> {
  return parsePrefsPatch(raw, DEFAULT_COACH_MARK_PREFS, parseCoachMarkPrefs, 'tour preference');
}

export function parseCodeWatchPatch(raw: unknown): PrefsPatch<CodeWatchPrefs> {
  return parsePrefsPatch(
    raw,
    DEFAULT_CODE_WATCH_PREFS,
    parseCodeWatchPrefs,
    'pull request watching preference'
  );
}

/**
 * why: unlike the others, a window that is not a whole number of days is
 * refused rather than parsed down to never. The person can see the number
 * is wrong, and silently saving something else would leave them thinking
 * it took.
 */
export function parseChatArchivePatch(raw: unknown): PrefsPatch<ChatArchivePrefs> {
  const parsed = parsePrefsPatch(
    raw,
    DEFAULT_CHAT_ARCHIVE_PREFS,
    parseChatArchivePrefs,
    'chat archive preference'
  );
  if (!parsed.ok) return parsed;
  const days: unknown =
    typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'afterDays') : null;
  if ('afterDays' in parsed.patch && days !== null && !isChatArchiveDays(days)) {
    return {
      ok: false,
      error: 'chatArchive.afterDays must be a whole number of days, or null for never',
    };
  }
  return parsed;
}

export * from './high-risk';
