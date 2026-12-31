/**
 * What a notification preference IS, and how to read one — with no database
 * anywhere in sight.
 *
 * Split from the accessors so this half stays pure: the preferences page
 * renders it in the browser, the worker consults it before writing a row,
 * and a test can exercise the precedence table without a Postgres client
 * being pulled in behind it.
 */

/** One key per preference namespace (see CONNECTORS_KEY below). Add a namespace, not a column. */
export const NOTIFICATIONS_KEY = 'notifications';

/** Where a toast appears, for someone whose eyes live in one corner. */
export type ToastCorner = 'bottom-left' | 'bottom-right';

/**
 * The categories a person can have an opinion about come from the acts
 * themselves (@renkei/tool-outcomes), re-exported here so a preferences UI
 * needs only one import. Defining them twice would eventually mean a switch
 * for a category nothing emits, or a category with no switch.
 */
export { ACT_CATEGORIES, type ActCategory } from '@renkei/tool-outcomes';

import {
  parseCodeThemeList,
  parseCodeThemeRef,
  parseCodeThemeRules,
  type ImportedCodeTheme,
  type CodeThemeRule,
} from './code-themes';

/** Code themes are part of the theme preferences; one import serves a page that needs both. */
export * from './code-themes';
/** So are app themes: the look a person picks beside Auto/Light/Dark. */
export * from './app-themes';
import { parseAppThemePick } from './app-themes';

/**
 * One event, three places it can reach someone: the in-app feed (and the
 * push it triggers while Renkei is closed), an email, a WebEx message. Not
 * every event offers all three — see `PauseDelivery` below.
 */
export interface DeliveryPrefs {
  app: boolean;
  email: boolean;
  webex: boolean;
}

/**
 * An approval or a question is not really optional in the app: the run is
 * physically parked behind that card, so there is nothing to turn off —
 * only whether it ALSO reaches you by email or WebEx while it waits.
 */
export interface PauseDeliveryPrefs {
  email: boolean;
  webex: boolean;
}

/**
 * The events an AGENT can be overridden on — the same five that carry a
 * real DeliveryPrefs/PauseDeliveryPrefs shape at the general-preference
 * level. `acts` is deliberately excluded: connector × category × channel ×
 * agent is a combinatorial size no table could stay scannable at.
 */
export interface AgentNotificationOverride {
  runStarted?: DeliveryPrefs;
  runFinished?: DeliveryPrefs;
  runFailed?: DeliveryPrefs;
  agentEditedByOthers?: DeliveryPrefs;
  approvalNeeded?: PauseDeliveryPrefs;
  questionAsked?: PauseDeliveryPrefs;
}

/** The five keys `AgentNotificationOverride` and the run/edit events share. */
export type OverridableEvent = keyof AgentNotificationOverride;

export interface NotificationPrefs {
  /**
   * Off by default. An agent starting is not news — it is the most frequent
   * thing that happens and the least informative, and defaulting it on
   * would teach people to ignore the whole feed in week one.
   */
  runStarted: DeliveryPrefs;
  runFinished: DeliveryPrefs;
  runFailed: DeliveryPrefs;
  /**
   * On by default: when someone the agent was shared with saves a change
   * to it, the owner hears about it. The audit trail records the edit
   * either way — this switch only controls the notification.
   */
  agentEditedByOthers: DeliveryPrefs;
  /** A run pausing for a decision. The card is fixed on; email/WebEx are not. */
  approvalNeeded: PauseDeliveryPrefs;
  /** A run pausing for an answer. Same shape, same reasoning. */
  questionAsked: PauseDeliveryPrefs;
  /**
   * Batch jobs (a document OCR pipeline over a folder of files, and
   * whatever kinds follow). Addressed to the batch's owner — for a
   * scheduled batch, whoever owns the schedule. Same three channels as a
   * run event, the same "started is off, finished and failed are on"
   * defaults, and NOT per-agent overridable: a batch has no agent.
   */
  batchStarted: DeliveryPrefs;
  batchFinished: DeliveryPrefs;
  batchFailed: DeliveryPrefs;
  /**
   * A Microsoft Fabric definition the person asked for (a notebook's or a
   * pipeline's) has arrived — or failed — after they left the page that was
   * waiting for it. Never sent while that page is open: it shows the
   * arrival itself. On in the app by default, like a batch finishing.
   */
  fabricDefinitionReady: DeliveryPrefs;
  /**
   * Deployments and application health, for the code spaces a person
   * owns or was given: a pipeline's deploy step reporting how it went, and
   * a deployed application's health check-ins. Sent only to someone with a
   * Bitbucket or GitHub connection. On by default for what needs someone —
   * a deploy that failed, an application that stopped checking in, said it
   * was stopping, or reports a problem — and off for the rest.
   */
  deploymentFailed: DeliveryPrefs;
  deploymentSucceeded: DeliveryPrefs;
  /** Three check-ins missed in a row. */
  appFailed: DeliveryPrefs;
  /** It said it was stopping, and has not checked in since. */
  appStopped: DeliveryPrefs;
  /** It checked in as `error` or `degraded`. */
  appUnhealthy: DeliveryPrefs;
  /** A check-in is overdue: potentially failing. */
  appLate: DeliveryPrefs;
  /** Healthy again after any of the above. */
  appRecovered: DeliveryPrefs;
  /**
   * On by default: something happened on a pull request one of the
   * person's chats is watching — its pipeline ended, it was reviewed or
   * commented on, merged or declined, or the pipeline its merge started
   * ended. One switch for all of it: the watch is already the choice of
   * what to hear about.
   */
  pullRequestWatched: DeliveryPrefs;
  /**
   * On by default: someone shares a chat of theirs with you. Not
   * per-agent overridable — a chat has no agent.
   */
  chatShared: DeliveryPrefs;
  /** On by default: someone shares an agent of theirs with you. */
  agentShared: DeliveryPrefs;
  /**
   * Off by default. A desktop pop-up when an agent's reply lands in one of
   * your chats while this tab isn't the one in front — the in-app feed and
   * the pop-up pile already cover a tab that IS in front (see
   * `apps/web/public/sw.js`'s own focus check), so this is reach only, the
   * same role `sendPush` plays for every other event. Email and WebEx make
   * no sense for a single chat reply the way they do for a run finishing,
   * so unlike the events above this is a plain switch rather than a
   * three-channel triple.
   */
  chatReplyDesktop: boolean;
  /**
   * On by default. Where a click on a system notification (the OS banner
   * `sendPush` raises) lands when the notification is about something
   * that lives in another application — a Jira issue, a WebEx space: with
   * this on, that application; off, Renkei's own notifications page, from
   * which the link is still one tap away. Either way the click marks the
   * notification read. A notification about something inside Renkei (a
   * chat reply, a permission a chat is waiting on) opens that thing in
   * Renkei regardless.
   */
  openInSourceApp: boolean;
  /**
   * For administrators, on by default: a notification each time somebody
   * reports a problem (Organization › Reports). Nobody else is sent one,
   * whatever this says.
   */
  reportIssues: boolean;
  /**
   * For administrators, off by default: ratings of chat replies can come
   * often, so nothing is sent unless this is on, and then never one each
   * but a count of what gathered, at most once an hour.
   */
  reportRatings: boolean;
  /**
   * connector → category → delivery. Absent = the category default for
   * `app`, off for `email`/`webex`. Category, not per-act: an act-by-act
   * grid times three channels was tried (see the preferences form's own
   * history) and it does not survive contact with eleven connectors and a
   * couple hundred acts between them.
   */
  acts: Record<string, Record<string, DeliveryPrefs>>;
  /**
   * agentId → the events THIS agent overrides. Still one person's own
   * document — an override is a field the person themself chose, for a
   * moment they read as belonging to that specific agent ("page me for
   * Sunday Sweep even though I don't want that in general"), not a second,
   * disconnected preference system: it fills in from, and is read
   * alongside, everything above rather than replacing it (see
   * `effectiveDelivery`/`effectivePauseDelivery`).
   */
  agentOverrides: Record<string, AgentNotificationOverride>;
  /** Whether anything pops up in the corner; the page always fills. */
  toastsEnabled: boolean;
  toastCorner: ToastCorner;
}

/*
  Native browser notifications (the OS banner for a background tab) are
  deliberately NOT in here. `Notification.permission` is per-origin and
  per-BROWSER — granting it on a laptop says nothing about a phone, and a
  synced "on" from the database would claim a state that browser has never
  actually agreed to. That preference lives in this browser's own
  localStorage instead (apps/web/lib/desktop-notifications-storage.ts),
  scoped by tenant, next to the permission it can only ever describe
  locally.
*/

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  // App defaults match the old plain booleans; email/WebEx start off for
  // everyone until turned on, same as every other channel in this file.
  runStarted: { app: false, email: false, webex: false },
  runFinished: { app: true, email: false, webex: false },
  runFailed: { app: true, email: false, webex: false },
  agentEditedByOthers: { app: true, email: false, webex: false },
  // Off for everyone until turned on by hand — an approval or question
  // already shows in the app regardless, so this is purely "also page me".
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
  pullRequestWatched: { app: true, email: false, webex: false },
  chatShared: { app: true, email: false, webex: false },
  agentShared: { app: true, email: false, webex: false },
  chatReplyDesktop: false,
  openInSourceApp: true,
  reportIssues: true,
  reportRatings: false,
  acts: {},
  agentOverrides: {},
  toastsEnabled: true,
  toastCorner: 'bottom-right',
};

/**
 * Whether a category is wanted, on the App channel, when nobody has said
 * otherwise. Email and WebEx have no such default — they start off for
 * every category, every connector, until someone turns one on.
 *
 * 'other' is OFF even on App: it is the uncurated majority — every act tool
 * with no declared outcome — and switching it on is one control for
 * somebody who wants everything. Defaulting it on would bury the five
 * categories that carry a real sentence under a hundred that say "ran a
 * tool".
 */
export function defaultForCategory(category: string): boolean {
  return category !== 'other';
}

/** The three channels' defaults for one category, before anyone has chosen. */
function defaultDelivery(category: string): DeliveryPrefs {
  return { app: defaultForCategory(category), email: false, webex: false };
}

/**
 * The effective app/email/webex delivery for one connector's category —
 * defaults filled in wherever the person hasn't chosen.
 */
export function deliveryForCategory(
  prefs: NotificationPrefs,
  connector: string | null,
  category: string
): DeliveryPrefs {
  const stored = connector ? prefs.acts[connector]?.[category] : undefined;
  return stored ?? defaultDelivery(category);
}

/** Does this person want to hear about this category of act, on this channel? */
export function wantsAct(
  prefs: NotificationPrefs,
  connector: string | null,
  category: string,
  channel: keyof DeliveryPrefs = 'app'
): boolean {
  return deliveryForCategory(prefs, connector, category)[channel];
}

/**
 * The delivery that actually applies to one run/edit event — the agent's
 * own override when it set one for this event, otherwise the general
 * preference. `agentId` is optional because not every caller has one yet
 * (a run whose agent was deleted mid-flight, a path with no agent context
 * at all); no id or no override both mean "just the general preference".
 */
export function effectiveDelivery(
  prefs: NotificationPrefs,
  agentId: string | null | undefined,
  key: 'runStarted' | 'runFinished' | 'runFailed' | 'agentEditedByOthers'
): DeliveryPrefs {
  const override = agentId ? prefs.agentOverrides[agentId]?.[key] : undefined;
  return override ?? prefs[key];
}

/** The three batch-job events, in the order a preferences page lists them. */
export const BATCH_EVENTS = ['batchStarted', 'batchFinished', 'batchFailed'] as const;
export type BatchEvent = (typeof BATCH_EVENTS)[number];

/**
 * Which batch event a batch's terminal status is news for. 'partial' counts
 * as finished, not failed: the batch did its job for most of its items,
 * and the failed count is in the notification either way.
 */
export function batchEventForStatus(status: string): 'batchFinished' | 'batchFailed' {
  return status === 'failed' ? 'batchFailed' : 'batchFinished';
}

/** Same idea as `effectiveDelivery`, for the two pause events. */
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
 * One channel triple, with anything unrecognized falling back per-key.
 *
 * A bare boolean is also accepted, and treated as the App channel alone
 * (email/webex default to off, same as they would for a fresh entry):
 * `runStarted`/`runFinished`/`runFailed`/`agentEditedByOthers` and every
 * `acts[connector][category]` entry used to BE a plain boolean before this
 * shape existed, so a person's saved "off" from before that migration must
 * still read as off, not silently reset to the default the moment they
 * load this page again.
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

/** connector → category → DeliveryPrefs, dropping anything malformed. */
function actsMap(current: unknown): Record<string, Record<string, DeliveryPrefs>> {
  if (typeof current !== 'object' || current === null || Array.isArray(current)) return {};
  const out: Record<string, Record<string, DeliveryPrefs>> = {};
  for (const [connector, categories] of Object.entries(current)) {
    if (typeof categories !== 'object' || categories === null || Array.isArray(categories)) {
      continue;
    }
    const inner: Record<string, DeliveryPrefs> = {};
    for (const [category, entry] of Object.entries(categories)) {
      // A boolean is the pre-migration shape (see deliveryPrefs) and a real
      // choice someone made — kept. Anything else that isn't a valid triple
      // was never a real choice, and storing one anyway would invent a
      // preference nobody set, so THAT is dropped rather than defaulted.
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

/** One agent's override — every key optional, dropped rather than defaulted when malformed. */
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
  // An override with nothing valid in it isn't an override at all.
  return Object.keys(out).length > 0 ? out : null;
}

/** agentId → override, dropping any agent id whose entry has nothing usable. */
function agentOverridesMap(current: unknown): Record<string, AgentNotificationOverride> {
  if (typeof current !== 'object' || current === null || Array.isArray(current)) return {};
  const out: Record<string, AgentNotificationOverride> = {};
  for (const [agentId, entry] of Object.entries(current)) {
    const parsed = agentOverrideOf(entry);
    if (parsed) out[agentId] = parsed;
  }
  return out;
}

/** Parse a stored value into the typed shape, defaults filling any gap. */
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
    pullRequestWatched: deliveryPrefs(
      raw.pullRequestWatched,
      DEFAULT_NOTIFICATION_PREFS.pullRequestWatched
    ),
    chatShared: deliveryPrefs(raw.chatShared, DEFAULT_NOTIFICATION_PREFS.chatShared),
    agentShared: deliveryPrefs(raw.agentShared, DEFAULT_NOTIFICATION_PREFS.agentShared),
    chatReplyDesktop: boolOr(raw.chatReplyDesktop, DEFAULT_NOTIFICATION_PREFS.chatReplyDesktop),
    openInSourceApp: boolOr(raw.openInSourceApp, DEFAULT_NOTIFICATION_PREFS.openInSourceApp),
    reportIssues: boolOr(raw.reportIssues, DEFAULT_NOTIFICATION_PREFS.reportIssues),
    reportRatings: boolOr(raw.reportRatings, DEFAULT_NOTIFICATION_PREFS.reportRatings),
    acts: actsMap(raw.acts),
    agentOverrides: agentOverridesMap(raw.agentOverrides),
    toastsEnabled: boolOr(raw.toastsEnabled, DEFAULT_NOTIFICATION_PREFS.toastsEnabled),
    toastCorner: corner,
  };
}

/** A patch of one preferences document, or why it was refused. */
export type PrefsPatch<T> = { ok: true; patch: Partial<T> } | { ok: false; error: string };

/**
 * A change to some fields of one preferences document (PATCH
 * /api/preferences): the fields sent, each normalised exactly as a whole
 * document would be (`parse` falls an unrecognised value back to its
 * default), and nothing else. A field the document does not have is
 * refused rather than dropped, and so is an empty patch: either is a
 * caller's mistake, and silently saving nothing would look like success.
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

/** Some notification preferences (see parsePrefsPatch). */
export function parseNotificationPatch(raw: unknown): PrefsPatch<NotificationPrefs> {
  return parsePrefsPatch(
    raw,
    DEFAULT_NOTIFICATION_PREFS,
    parseNotificationPrefs,
    'notification preference'
  );
}

/**
 * The connectors a person has added to their own connectors page.
 *
 * A second key rather than a field on the notification preferences: they are
 * read on different pages by different code, and one growing JSON blob would
 * mean the notification worker parsing catalog choices it has no use for.
 */
export const CONNECTORS_KEY = 'connectors';

export interface ConnectorPrefs {
  /**
   * Capability keys the person chose to show on their connectors page.
   * A layout preference and nothing more: it never widens or narrows which
   * tools register — that is provisioning and org policy — so a person who
   * connected something without "adding" it keeps their tools, and the page
   * shows the card anyway (added ∪ connected).
   */
  added: string[];
}

export const DEFAULT_CONNECTOR_PREFS: ConnectorPrefs = { added: [] };

/** Survives whatever jsonb hands back; anything unrecognisable is the default. */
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
 * Which look the UI renders in — a third scope, next to notifications and
 * connectors, for the same reason CONNECTORS_KEY is its own key rather than
 * a field on NotificationPrefs: read by different code (the theme script
 * that runs before first paint, rather than the notification worker), so
 * one growing JSON blob would mean that code parsing preferences it has no
 * use for.
 */
export const THEME_KEY = 'theme';

/**
 * 'auto' follows the browser's `prefers-color-scheme` and updates live if it
 * changes (a laptop's scheduled night mode, say); 'light'/'dark' pin the UI
 * regardless of the system setting.
 */
export type ThemeMode = 'auto' | 'light' | 'dark';

export interface ThemePrefs {
  mode: ThemeMode;
  /**
   * The app theme this person picked (app-themes.ts): one of the
   * organization's, by its id. Null, the default, follows the
   * organization's default, as does a pick whose theme has since been
   * deleted.
   */
  appTheme: string | null;
  /**
   * The font and the spacing this person picked, each from its own list
   * of the organization's and each apart from the colour theme. Null
   * follows the organization's default for that list.
   */
  appFont: string | null;
  appDensity: string | null;
  /**
   * Off by default: a fenced code block is already legible without a
   * gutter, and turning it on for everyone would print a column of digits
   * across every short snippet a reply happens to include. The gutter is
   * pure CSS (a counter, incremented per line) rather than text the
   * markup carries, so it never rides along when a block's code is
   * copied — see apps/web/app/(app)/chat/_components/markdown.tsx.
   */
  codeLineNumbers: boolean;
  /**
   * VS Code themes this person imported (code-themes.ts), beside the
   * organization's and the predefined ones. Empty by default.
   */
  codeThemes: ImportedCodeTheme[];
  /**
   * The theme code is drawn in on a light page and on a dark one:
   * `builtin:<id>` for a predefined theme, `org:<id>` for one of the
   * organization's, `own:<id>` for one of `codeThemes`. Null, the default, follows the organization's default
   * for that scheme, as does a pick whose theme has since been deleted.
   */
  lightCodeTheme: string | null;
  darkCodeTheme: string | null;
  /**
   * A different theme for files of some extensions (`.sql` in one theme,
   * the rest in the usual one), each named as a pick is. Empty by
   * default; the organization's rules apply where these say nothing.
   */
  codeThemeRules: CodeThemeRule[];
}

export const DEFAULT_THEME_PREFS: ThemePrefs = {
  mode: 'auto',
  appTheme: null,
  appFont: null,
  appDensity: null,
  codeLineNumbers: false,
  codeThemes: [],
  lightCodeTheme: null,
  darkCodeTheme: null,
  codeThemeRules: [],
};

/** Survives whatever jsonb hands back; anything unrecognisable is 'auto'/off. */
export function parseThemePrefs(stored: unknown): ThemePrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_THEME_PREFS;
  }
  const raw: Record<string, unknown> = { ...stored };
  const mode = raw.mode === 'light' || raw.mode === 'dark' ? raw.mode : 'auto';
  return {
    mode,
    appTheme: parseAppThemePick(raw.appTheme),
    appFont: parseAppThemePick(raw.appFont),
    appDensity: parseAppThemePick(raw.appDensity),
    codeLineNumbers: boolOr(raw.codeLineNumbers, DEFAULT_THEME_PREFS.codeLineNumbers),
    codeThemes: parseCodeThemeList(raw.codeThemes),
    lightCodeTheme: parseCodeThemeRef(raw.lightCodeTheme),
    darkCodeTheme: parseCodeThemeRef(raw.darkCodeTheme),
    codeThemeRules: parseCodeThemeRules(raw.codeThemeRules),
  };
}

/**
 * How the chat sounds to this person — a fourth scope, for the same reason
 * as the others: the chat page reads it on every load and the preferences
 * page writes it, and neither has any use for the notification grid.
 *
 * Only ever consulted when the org has a voice service configured; an
 * unconfigured org stores nothing and shows nothing. The voice id is the
 * vendor's (`en-US-JennyNeural`) and is checked against the org's live
 * voice list where it is used, never here — a voice the vendor retired
 * simply falls back to the org default.
 */
export const VOICE_KEY = 'voice';

export interface VoicePrefs {
  /** A vendor voice id; null means the org's default voice. */
  voice: string | null;
  /** 1 is the voice's natural pace; kept within 0.5–2. */
  rate: number;
  /** Read every reply aloud as it arrives, without pressing anything. */
  autoPlay: boolean;
  /**
   * The language replies are spoken in, and the one voice mode listens for
   * when it is not detecting; null means the org's default.
   */
  locale: string | null;
  /**
   * Hear which language was spoken rather than assume `locale`: an
   * utterance in any language comes back as said. On by default, so nobody
   * has to name their language before they can be understood; off pins
   * recognition to `locale`, for a vendor or a room where detection
   * misfires.
   */
  detectLanguage: boolean;
  /**
   * Voice mode as a walkie-talkie: a press starts a recording and a press
   * ends it, instead of the microphone deciding from a pause. Off by
   * default; for people whose pauses mid-thought were being sent as
   * messages, and for noisy rooms.
   */
  pushToTalk: boolean;
  /** The colour of the assistant's wave — a reply being read: a rainbow, or one hue. */
  accent: VoiceAccent;
  /** The colour of the person's own wave — listening, dictating — distinct from the assistant's. */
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

/**
 * A vendor's voice id, or null for anything that cannot be one. Azure's HD
 * voices carry a colon (`en-US-Adam:DragonHDLatestNeural`). The one rule for
 * what may be stored as a choice and what the speech route may be asked for:
 * were they to differ, a voice on offer would play as the default.
 */
export function parseVoiceId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9_:.-]{0,119}$/.test(trimmed) ? trimmed : null;
}

function voiceIdOr(value: unknown, fallback: string | null): string | null {
  if (value === null) return null;
  return parseVoiceId(value) ?? fallback;
}

/** A BCP-47 tag such as `en-US`, canonicalised; anything else is the fallback. */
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

/** Survives whatever jsonb hands back; anything unrecognisable is the default. */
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
 * Which image generation model a person's chats draw with, when the org has
 * several (the model rows whose API surface is an image one). A model row
 * id; null means "no preference" and the chat takes the org's first image
 * model by name. Checked against the org's live image models where it is
 * used, never here — a model the admin has since disabled or removed just
 * falls back to the first, so a stale pick can never block a picture.
 */
export const IMAGE_KEY = 'image';

export interface ImagePrefs {
  modelId: string | null;
}

export const DEFAULT_IMAGE_PREFS: ImagePrefs = { modelId: null };

/** Survives whatever jsonb hands back; anything unrecognisable is the default. */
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
 * Which model a person's new chats start on, when the org offers several.
 * A model row id; null means "no preference" and a new chat takes the
 * organization's default. A space with a model of its own comes first
 * (a chat space or a code space); this is what its chats fall back to.
 * Checked against the org's live chat models where it is used, never here:
 * a model the admin has since disabled just falls back to the default.
 */
export const CHAT_MODEL_KEY = 'chat_model';

export interface ChatModelPrefs {
  modelId: string | null;
}

export const DEFAULT_CHAT_MODEL_PREFS: ChatModelPrefs = { modelId: null };

/** Survives whatever jsonb hands back; anything unrecognisable is the default. */
export function parseChatModelPrefs(stored: unknown): ChatModelPrefs {
  return parseImagePrefs(stored);
}

/**
 * Which model a person's new chats in a code space start on, when the
 * org offers several. A model row id; null means "no preference": the
 * chat then takes the person's preferred chat model (CHAT_MODEL_KEY), else
 * the organization's default. A code space with a model of its own
 * comes first. Checked against the org's live chat models where it is
 * used, never here.
 */
export const CODE_MODEL_KEY = 'code_model';

export interface CodeModelPrefs {
  modelId: string | null;
}

export const DEFAULT_CODE_MODEL_PREFS: CodeModelPrefs = { modelId: null };

/** Survives whatever jsonb hands back; anything unrecognisable is the default. */
export function parseCodeModelPrefs(stored: unknown): CodeModelPrefs {
  return parseImagePrefs(stored);
}

/**
 * Whether the coach marks — the guided tours that walk somebody through a
 * workflow (apps/web/lib/coach-marks) — may start on their own when this
 * person lands on a page with one they have not seen. A fifth scope, read
 * by the tenant layout on every page and written from the Tutorials page
 * and the tour card's own "Don't show tutorials". Off never hides a tour
 * the person starts by hand; it only stops them appearing unasked. Which
 * tours they have seen is not a preference but a record, and lives in
 * `coach_mark_progress`.
 */
export const COACH_MARKS_KEY = 'coach_marks';

export interface CoachMarkPrefs {
  /** Tours may appear unasked on a page whose tour this person has not seen. */
  autoStart: boolean;
}

export const DEFAULT_COACH_MARK_PREFS: CoachMarkPrefs = { autoStart: true };

/** Survives whatever jsonb hands back; anything unrecognisable is the default. */
export function parseCoachMarkPrefs(stored: unknown): CoachMarkPrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_COACH_MARK_PREFS;
  }
  const raw: Record<string, unknown> = { ...stored };
  return { autoStart: boolOr(raw.autoStart, DEFAULT_COACH_MARK_PREFS.autoStart) };
}

/**
 * What a chat in a code space does, unasked, about the pull requests it
 * opens (apps/web/lib/code/pr-tools.ts). Watching is on by default: the
 * chat subscribes to the pull request's pipeline and says how it ended.
 * Fixing is off by default: a failed pipeline is reported, and the chat
 * changes nothing until the person says so; on, it may push a fix to the
 * pull request's own branch. Neither ever merges anything, and what a
 * person tells a chat about one pull request ("watch this one", "leave
 * the pipeline alone here") comes before both.
 */
export const CODE_WATCH_KEY = 'code_watch';

export interface CodeWatchPrefs {
  /** A chat watches the pipeline of a pull request it opens, without being asked. */
  watchPipelines: boolean;
  /** A chat may fix a failing pipeline on a pull request it watches, without being asked. */
  fixFailures: boolean;
}

export const DEFAULT_CODE_WATCH_PREFS: CodeWatchPrefs = {
  watchPipelines: true,
  fixFailures: false,
};

/** Survives whatever jsonb hands back; anything unrecognisable is the default. */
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

/** How the code pane behaves for a person. */
export const CODE_EDITOR_KEY = 'code_editor';

export interface CodeEditorPrefs {
  /** Files that change in the checkout flash in the tree, and the open one's border does. */
  flashChanges: boolean;
}

export const DEFAULT_CODE_EDITOR_PREFS: CodeEditorPrefs = { flashChanges: true };

/** Survives whatever jsonb hands back; anything unrecognisable is the default. */
export function parseCodeEditorPrefs(stored: unknown): CodeEditorPrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_CODE_EDITOR_PREFS;
  }
  const raw: Record<string, unknown> = { ...stored };
  return { flashChanges: boolOr(raw.flashChanges, DEFAULT_CODE_EDITOR_PREFS.flashChanges) };
}

/**
 * Whether a person's chats are archived on their own once they have sat
 * untouched for a while. Off (null) by default: archiving hides a chat from
 * the list, so it has to be a choice someone makes, not something that
 * happens to them. Archiving is reversible — unarchive brings the chat back
 * with its messages — which is why the sweep can act on it without asking.
 */
export const CHAT_ARCHIVE_KEY = 'chat_archive';

/** The longest idle period a person can pick; past this, retention decides. */
export const CHAT_ARCHIVE_MAX_DAYS = 3_650;

export interface ChatArchivePrefs {
  /** Days a chat may go untouched before it is archived. Null = never. */
  afterDays: number | null;
}

export const DEFAULT_CHAT_ARCHIVE_PREFS: ChatArchivePrefs = { afterDays: null };

/** A whole number of days a person can choose: 1 up to the ceiling. */
export function isChatArchiveDays(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= CHAT_ARCHIVE_MAX_DAYS
  );
}

/** Survives whatever jsonb hands back; anything unrecognisable is the default. */
export function parseChatArchivePrefs(stored: unknown): ChatArchivePrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_CHAT_ARCHIVE_PREFS;
  }
  const days: unknown = Reflect.get(stored, 'afterDays');
  return { afterDays: isChatArchiveDays(days) ? days : null };
}

/**
 * The idle period the sweep actually applies. The org's chat retention is a
 * ceiling: with a retention window set, the person's number is capped at it,
 * so a chat is archived before the org would prune it, never after. Retention
 * of 0 (keep everything) caps nothing. Read at sweep time, so lowering the
 * org's retention later takes effect without touching anyone's preference.
 */
export function effectiveArchiveDays(
  prefs: ChatArchivePrefs,
  orgRetentionDays: number
): number | null {
  if (prefs.afterDays === null) return null;
  return orgRetentionDays > 0 ? Math.min(prefs.afterDays, orgRetentionDays) : prefs.afterDays;
}

/**
 * Whether a chat suggests what to ask next over its box. On by default; a
 * person who finds the suggestions in the way turns them off, and no call
 * to the model is made for them.
 */
export const SUGGESTIONS_KEY = 'suggestions';

export interface SuggestionPrefs {
  /** Chats suggest up to three prompts from the conversation so far. */
  enabled: boolean;
}

export const DEFAULT_SUGGESTION_PREFS: SuggestionPrefs = { enabled: true };

/** Survives whatever jsonb hands back; anything unrecognisable is the default. */
export function parseSuggestionPrefs(stored: unknown): SuggestionPrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_SUGGESTION_PREFS;
  }
  const raw: Record<string, unknown> = { ...stored };
  return { enabled: boolOr(raw.enabled, DEFAULT_SUGGESTION_PREFS.enabled) };
}

/**
 * What Renkei holds about the person themselves (Preferences › Account).
 */
export const ACCOUNT_KEY = 'account';

export interface AccountPrefs {
  /**
   * The time zone the person chose. Null follows their browser: a chat
   * uses the zone it reports, and what runs with no browser there uses the
   * one last seen (`BriefingPrefs.timeZone`).
   */
  timeZone: string | null;
}

export const DEFAULT_ACCOUNT_PREFS: AccountPrefs = { timeZone: null };

/** Survives whatever jsonb hands back; anything unrecognisable is the default. */
export function parseAccountPrefs(stored: unknown): AccountPrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_ACCOUNT_PREFS;
  }
  const zone: unknown = Reflect.get(stored, 'timeZone');
  return { timeZone: isZoneName(zone) ? zone : null };
}

/** Some account preferences (see parsePrefsPatch). A zone nobody knows is refused, not dropped. */
export function parseAccountPatch(raw: unknown): PrefsPatch<AccountPrefs> {
  const parsed = parsePrefsPatch(
    raw,
    DEFAULT_ACCOUNT_PREFS,
    parseAccountPrefs,
    'account preference'
  );
  if (!parsed.ok) return parsed;
  const zone: unknown = typeof raw === 'object' && raw ? Reflect.get(raw, 'timeZone') : null;
  if (zone !== null && !isZoneName(zone)) {
    return { ok: false, error: 'account.timeZone must be a time zone name, or null' };
  }
  return parsed;
}

/**
 * A person's Home briefing: what changed in their tools, written for them
 * in the background twice a day. On by default; a person turns it off
 * here, moves its two times, and leaves out connectors they would rather
 * it did not read.
 */
export const BRIEFING_KEY = 'briefing';

/** The last minute of a day, counted from midnight. */
const LAST_MINUTE_OF_DAY = 24 * 60 - 1;

export interface BriefingPrefs {
  enabled: boolean;
  /** When the morning one is written: minutes after midnight, in `timeZone`. */
  morningAt: number;
  /** When the afternoon one is written, likewise. */
  afternoonAt: number;
  /** Monday to Friday only. */
  weekdaysOnly: boolean;
  /**
   * The hours the person is at work, as minutes after midnight in
   * `timeZone`: the stretch of the day Home draws their meetings in, and
   * what a briefing is told their day is.
   */
  activeFrom: number;
  activeTo: number;
  /**
   * The zone a browser of theirs last said they are in: Home keeps it
   * current. A zone they chose (`AccountPrefs.timeZone`) goes before it,
   * and the organization's stands in while there is neither.
   */
  timeZone: string | null;
  /**
   * Connectors left out, by capability key. The ones left out rather than
   * the ones included, so a connector added later is in without asking.
   */
  excludedConnectors: string[];
  /**
   * What the briefing looks for in a connector, in the person's own words,
   * by capability key. One that is not here goes by the organization's
   * words, and by the built-in ones where it wrote none.
   */
  lookFor: Record<string, string>;
  /** Read to them when they ask: a script is written with each briefing, and Home offers to play it. */
  readAloud: boolean;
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
  lookFor: {},
  readAloud: false,
};

/** The longest "what to look for" a person may write for one connector: as long as the organization's. */
export const BRIEFING_WORDS_MAX_CHARS = 2000;

/** Words by connector: trimmed, cut to length, and none kept that say nothing. */
function parseLookFor(stored: unknown): Record<string, string> {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {};
  return Object.fromEntries(
    Object.entries(stored).flatMap(([key, value]: [string, unknown]): [string, string][] => {
      const words = typeof value === 'string' ? value.trim() : '';
      return key && words ? [[key, words.slice(0, BRIEFING_WORDS_MAX_CHARS)]] : [];
    })
  );
}

/** A time of day a person can choose: a whole minute, midnight to 23:59. */
export function isMinuteOfDay(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= LAST_MINUTE_OF_DAY
  );
}

/** Whether `Intl` knows this zone name. */
function isZoneName(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Survives whatever jsonb hands back; anything unrecognisable is the default. */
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
    // Hours that do not make a day (the end at or before the start) are the default ones.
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
    lookFor: parseLookFor(raw.lookFor),
    readAloud: boolOr(raw.readAloud, DEFAULT_BRIEFING_PREFS.readAloud),
  };
}

/**
 * Some briefing preferences (see parsePrefsPatch). A time that is not a
 * minute of the day, or a zone nobody knows, is refused rather than parsed
 * down to the default: the person would be told it saved and be briefed
 * at some other hour.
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
  // The two ends of the day are saved together or not at all: one alone
  // could land on the wrong side of the one already stored.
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
  const lookFor = sent('lookFor');
  if (typeof lookFor === 'object' && lookFor !== null) {
    const over = Object.values(lookFor).some(
      (words: unknown) =>
        typeof words === 'string' && words.trim().length > BRIEFING_WORDS_MAX_CHARS
    );
    if (over) {
      return {
        ok: false,
        error: `What to look for can be at most ${BRIEFING_WORDS_MAX_CHARS} characters`,
      };
    }
  }
  return parsed;
}

/** Some theme preferences (see parsePrefsPatch). */
export function parseThemePatch(raw: unknown): PrefsPatch<ThemePrefs> {
  return parsePrefsPatch(raw, DEFAULT_THEME_PREFS, parseThemePrefs, 'theme preference');
}

/** Some voice preferences (see parsePrefsPatch). */
export function parseVoicePatch(raw: unknown): PrefsPatch<VoicePrefs> {
  return parsePrefsPatch(raw, DEFAULT_VOICE_PREFS, parseVoicePrefs, 'voice preference');
}

/** Some image preferences (see parsePrefsPatch). */
export function parseImagePatch(raw: unknown): PrefsPatch<ImagePrefs> {
  return parsePrefsPatch(raw, DEFAULT_IMAGE_PREFS, parseImagePrefs, 'image preference');
}

/** Some chat model preferences (see parsePrefsPatch). */
export function parseChatModelPatch(raw: unknown): PrefsPatch<ChatModelPrefs> {
  return parsePrefsPatch(
    raw,
    DEFAULT_CHAT_MODEL_PREFS,
    parseChatModelPrefs,
    'chat model preference'
  );
}

/** Some code space model preferences (see parsePrefsPatch). */
export function parseCodeModelPatch(raw: unknown): PrefsPatch<CodeModelPrefs> {
  return parsePrefsPatch(
    raw,
    DEFAULT_CODE_MODEL_PREFS,
    parseCodeModelPrefs,
    'code space model preference'
  );
}

/** Some tour preferences (see parsePrefsPatch). */
export function parseCoachMarkPatch(raw: unknown): PrefsPatch<CoachMarkPrefs> {
  return parsePrefsPatch(raw, DEFAULT_COACH_MARK_PREFS, parseCoachMarkPrefs, 'tour preference');
}

/** Some suggestion preferences (see parsePrefsPatch). */
export function parseSuggestionPatch(raw: unknown): PrefsPatch<SuggestionPrefs> {
  return parsePrefsPatch(
    raw,
    DEFAULT_SUGGESTION_PREFS,
    parseSuggestionPrefs,
    'suggestion preference'
  );
}

/** Some pull request watching preferences (see parsePrefsPatch). */
export function parseCodeWatchPatch(raw: unknown): PrefsPatch<CodeWatchPrefs> {
  return parsePrefsPatch(
    raw,
    DEFAULT_CODE_WATCH_PREFS,
    parseCodeWatchPrefs,
    'pull request watching preference'
  );
}

/** Some code pane preferences (see parsePrefsPatch). */
export function parseCodeEditorPatch(raw: unknown): PrefsPatch<CodeEditorPrefs> {
  return parsePrefsPatch(
    raw,
    DEFAULT_CODE_EDITOR_PREFS,
    parseCodeEditorPrefs,
    'code pane preference'
  );
}

/**
 * Some chat archive preferences (see parsePrefsPatch). Unlike the others a
 * window that is not a whole number of days is refused rather than parsed
 * down to never: the person can see the number is wrong, and silently
 * saving something else would leave them thinking it took.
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
