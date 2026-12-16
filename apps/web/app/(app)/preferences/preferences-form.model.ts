import {
  deliveryForCategory,
  type AgentNotificationOverride,
  type BatchEvent,
  type DeliveryPrefs,
  type NotificationPrefs,
  type OverridableEvent,
  type PauseDeliveryPrefs,
  type ToastCorner,
} from '@renkei/user-prefs/prefs';

export interface ConnectorRow {
  key: string;
  label: string;
  categories: string[];
}

export interface ChannelAvailability {
  outlook: boolean;
  webex: boolean;
}

/** invariant: null before the browser's answer is read. */
export type DesktopPermission = 'default' | 'granted' | 'denied' | 'unsupported' | null;

export type EnableOutcome = 'granted' | 'denied' | 'unsupported' | 'subscribe-failed';

export type DeliveryEvent =
  | 'runStarted'
  | 'runFinished'
  | 'runFailed'
  | 'agentEditedByOthers'
  | BatchEvent
  | 'fabricDefinitionReady'
  | DeploymentEvent
  | 'chatShared'
  | 'agentShared';

export type DeploymentEvent =
  | 'deploymentFailed'
  | 'deploymentSucceeded'
  | 'appFailed'
  | 'appStopped'
  | 'appUnhealthy'
  | 'appLate'
  | 'appRecovered';

export type RunEvent = 'runStarted' | 'runFinished' | 'runFailed' | 'agentEditedByOthers';
export type PauseEvent = 'approvalNeeded' | 'questionAsked';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';

export type NotificationGroup =
  | 'runs'
  | 'batch'
  | 'deployments'
  | 'sharing'
  | 'pauses'
  | 'overrides'
  | 'acts'
  | 'popups'
  | 'browser';

/**
 * invariant: every field of NotificationPrefs belongs to exactly one card
 * (preferences-form.model.test.ts checks). The desktop switch is not here: it
 * is this browser's own, applied at once.
 */
export const GROUP_FIELDS: Record<NotificationGroup, readonly (keyof NotificationPrefs)[]> = {
  runs: ['runStarted', 'runFinished', 'runFailed', 'agentEditedByOthers'],
  batch: ['batchStarted', 'batchFinished', 'batchFailed', 'fabricDefinitionReady'],
  deployments: [
    'deploymentFailed',
    'deploymentSucceeded',
    'appFailed',
    'appStopped',
    'appUnhealthy',
    'appLate',
    'appRecovered',
  ],
  sharing: ['chatShared', 'agentShared'],
  pauses: ['approvalNeeded', 'questionAsked'],
  overrides: ['agentOverrides'],
  acts: ['acts'],
  popups: ['toastsEnabled', 'toastCorner'],
  browser: ['chatReplyDesktop', 'openInSourceApp'],
};

/** invariant: in the order the form shows them. */
export const NOTIFICATION_GROUPS: readonly NotificationGroup[] = [
  'runs',
  'batch',
  'deployments',
  'sharing',
  'pauses',
  'overrides',
  'acts',
  'popups',
  'browser',
];

export interface PreferencesState {
  prefs: NotificationPrefs;
  /** invariant: as the server last confirmed; a card's unsaved changes are measured from it. */
  saved: NotificationPrefs;
  /** invariant: 'saved' lasts until the card's next change. */
  groups: Record<NotificationGroup, SaveStatus>;
  /** invariant: '' with no agents. */
  overrideAgentId: string;
  desktop: {
    /** invariant: this browser's own opt-in (its localStorage), not the synced prefs. */
    enabled: boolean;
    permission: DesktopPermission;
    /**
     * invariant: true when the browser said yes but telling the server about
     * this device failed.
     */
    subscribeError: boolean;
  };
}

export type PreferencesAction =
  | {
      type: 'categoryChannel';
      connector: string;
      category: string;
      channel: keyof DeliveryPrefs;
      on: boolean;
    }
  | { type: 'wholeConnector'; row: ConnectorRow; channel: keyof DeliveryPrefs; on: boolean }
  | { type: 'pauseChannel'; event: PauseEvent; channel: keyof PauseDeliveryPrefs; on: boolean }
  | { type: 'deliveryChannel'; event: DeliveryEvent; channel: keyof DeliveryPrefs; on: boolean }
  | { type: 'overrideToggled'; agentId: string; event: OverridableEvent; on: boolean }
  | {
      type: 'overrideChannel';
      agentId: string;
      event: RunEvent;
      channel: keyof DeliveryPrefs;
      on: boolean;
    }
  | {
      type: 'overridePauseChannel';
      agentId: string;
      event: PauseEvent;
      channel: keyof PauseDeliveryPrefs;
      on: boolean;
    }
  | { type: 'toastsEnabled'; on: boolean }
  | { type: 'toastCorner'; corner: ToastCorner }
  | { type: 'chatReplyDesktop'; on: boolean }
  | { type: 'openInSourceApp'; on: boolean }
  | { type: 'overrideAgentPicked'; agentId: string }
  | { type: 'saveSent'; group: NotificationGroup }
  /** invariant: `sent` is the patch that card's save sent (groupSaveRequest). */
  | { type: 'saved'; group: NotificationGroup; sent: Partial<NotificationPrefs> }
  | { type: 'saveFailed'; group: NotificationGroup }
  | { type: 'desktopRead'; enabled: boolean; permission: DesktopPermission }
  | { type: 'desktopOff' }
  | { type: 'desktopEnableAnswered'; outcome: EnableOutcome }
  | { type: 'permissionAnswered'; permission: DesktopPermission }
  | { type: 'subscriptionChecked'; ok: boolean };

export function initPreferences(input: {
  initial: NotificationPrefs;
  agents: { id: string }[];
}): PreferencesState {
  return {
    prefs: input.initial,
    saved: input.initial,
    groups: idleGroups(),
    overrideAgentId: input.agents[0]?.id ?? '',
    desktop: { enabled: false, permission: null, subscribeError: false },
  };
}

function idleGroups(): Record<NotificationGroup, SaveStatus> {
  return {
    runs: 'idle',
    batch: 'idle',
    deployments: 'idle',
    sharing: 'idle',
    pauses: 'idle',
    overrides: 'idle',
    acts: 'idle',
    popups: 'idle',
    browser: 'idle',
  };
}

function setAgentOverride<K extends OverridableEvent>(
  prefs: NotificationPrefs,
  agentId: string,
  event: K,
  next: AgentNotificationOverride[K]
): NotificationPrefs {
  const forAgent: AgentNotificationOverride = { ...prefs.agentOverrides[agentId], [event]: next };
  return { ...prefs, agentOverrides: { ...prefs.agentOverrides, [agentId]: forAgent } };
}

/**
 * invariant: no empty entry is kept; an agent with no override left is back
 * on the general preference.
 */
function clearAgentOverride(
  prefs: NotificationPrefs,
  agentId: string,
  event: OverridableEvent
): NotificationPrefs {
  const forAgent = { ...prefs.agentOverrides[agentId] };
  delete forAgent[event];
  const agentOverrides = { ...prefs.agentOverrides };
  if (Object.keys(forAgent).length > 0) agentOverrides[agentId] = forAgent;
  else delete agentOverrides[agentId];
  return { ...prefs, agentOverrides };
}

/** invariant: null for an action that is not a switch. */
function changedPrefs(
  prefs: NotificationPrefs,
  action: PreferencesAction
): NotificationPrefs | null {
  switch (action.type) {
    case 'categoryChannel': {
      // invariant: an explicit choice is stored whole, even when it matches
      // the default.
      const current = deliveryForCategory(prefs, action.connector, action.category);
      const forConnector = {
        ...(prefs.acts[action.connector] ?? {}),
        [action.category]: { ...current, [action.channel]: action.on },
      };
      return { ...prefs, acts: { ...prefs.acts, [action.connector]: forConnector } };
    }
    case 'wholeConnector': {
      const { row } = action;
      const forConnector = { ...(prefs.acts[row.key] ?? {}) };
      for (const category of row.categories) {
        const current = deliveryForCategory(prefs, row.key, category);
        forConnector[category] = { ...current, [action.channel]: action.on };
      }
      return { ...prefs, acts: { ...prefs.acts, [row.key]: forConnector } };
    }
    case 'pauseChannel':
      return { ...prefs, [action.event]: { ...prefs[action.event], [action.channel]: action.on } };
    case 'deliveryChannel':
      return { ...prefs, [action.event]: { ...prefs[action.event], [action.channel]: action.on } };
    case 'overrideToggled':
      // invariant: an override starts as a copy of the general preference.
      return action.on
        ? setAgentOverride(prefs, action.agentId, action.event, { ...prefs[action.event] })
        : clearAgentOverride(prefs, action.agentId, action.event);
    case 'overrideChannel': {
      const current = prefs.agentOverrides[action.agentId]?.[action.event];
      if (!current) return prefs;
      return setAgentOverride(prefs, action.agentId, action.event, {
        ...current,
        [action.channel]: action.on,
      });
    }
    case 'overridePauseChannel': {
      const current = prefs.agentOverrides[action.agentId]?.[action.event];
      if (!current) return prefs;
      return setAgentOverride(prefs, action.agentId, action.event, {
        ...current,
        [action.channel]: action.on,
      });
    }
    case 'toastsEnabled':
      return { ...prefs, toastsEnabled: action.on };
    case 'toastCorner':
      return { ...prefs, toastCorner: action.corner };
    case 'chatReplyDesktop':
      return { ...prefs, chatReplyDesktop: action.on };
    case 'openInSourceApp':
      return { ...prefs, openInSourceApp: action.on };
    default:
      return null;
  }
}

export function preferencesReducer(
  state: PreferencesState,
  action: PreferencesAction
): PreferencesState {
  const prefs = changedPrefs(state.prefs, action);
  if (prefs) {
    // why: a change makes its own card's "Saved." untrue of what is on
    // screen, so that one goes; every other card's stays.
    const groups = { ...state.groups };
    for (const group of NOTIFICATION_GROUPS) {
      const touched = GROUP_FIELDS[group].some((field) => prefs[field] !== state.prefs[field]);
      if (touched && groups[group] !== 'saving') groups[group] = 'idle';
    }
    return { ...state, prefs, groups };
  }
  switch (action.type) {
    case 'overrideAgentPicked':
      return { ...state, overrideAgentId: action.agentId };
    case 'saveSent':
      return { ...state, groups: { ...state.groups, [action.group]: 'saving' } };
    case 'saved':
      return {
        ...state,
        saved: { ...state.saved, ...action.sent },
        groups: { ...state.groups, [action.group]: 'saved' },
      };
    case 'saveFailed':
      return { ...state, groups: { ...state.groups, [action.group]: 'failed' } };
    case 'desktopRead':
      return {
        ...state,
        desktop: { ...state.desktop, enabled: action.enabled, permission: action.permission },
      };
    case 'desktopOff':
      return { ...state, desktop: { ...state.desktop, enabled: false, subscribeError: false } };
    case 'desktopEnableAnswered': {
      // why: the switch stays off unless the browser said yes and the server
      // heard about this device. "On" for something that can never fire would
      // look exactly like a bug.
      const { outcome } = action;
      return {
        ...state,
        desktop: {
          enabled: outcome === 'granted',
          permission:
            outcome === 'unsupported' ? 'unsupported' : outcome === 'denied' ? 'denied' : 'granted',
          subscribeError: outcome === 'subscribe-failed',
        },
      };
    }
    case 'permissionAnswered':
      return { ...state, desktop: { ...state.desktop, permission: action.permission } };
    case 'subscriptionChecked':
      return { ...state, desktop: { ...state.desktop, subscribeError: !action.ok } };
    default:
      return state;
  }
}

export function groupDirty(state: PreferencesState, group: NotificationGroup): boolean {
  return GROUP_FIELDS[group].some(
    (field) => JSON.stringify(state.prefs[field]) !== JSON.stringify(state.saved[field])
  );
}

/**
 * why: other cards saving at the same time are no obstacle: each sends a
 * patch of its own fields, which the server merges atomically.
 */
export function canSaveGroup(state: PreferencesState, group: NotificationGroup): boolean {
  return groupDirty(state, group) && state.groups[group] !== 'saving';
}

/**
 * why: nothing shows while there is nothing to save or report, so an
 * untouched card carries no button.
 */
export function groupSaveView(
  state: PreferencesState,
  group: NotificationGroup
): { show: boolean; label: string; message: 'saved' | 'failed' | null } {
  const status = state.groups[group];
  return {
    show: status !== 'idle' || groupDirty(state, group),
    label: status === 'saving' ? 'Saving…' : 'Save',
    message: status === 'saved' ? 'saved' : status === 'failed' ? 'failed' : null,
  };
}

/**
 * invariant: this card's fields as on screen and nothing else. Another card's
 * unsaved changes stay unsaved, and sending it twice changes nothing the
 * first did not.
 */
export function groupSaveRequest(
  state: PreferencesState,
  group: NotificationGroup
): { notifications: Partial<NotificationPrefs> } {
  const notifications: Partial<NotificationPrefs> = {};
  for (const field of GROUP_FIELDS[group]) {
    Object.assign(notifications, { [field]: state.prefs[field] });
  }
  return { notifications };
}

/**
 * invariant: the "Allow notifications" re-ask shows only when the switch
 * reads on but the browser has drifted back to asking.
 */
export function desktopView(state: PreferencesState): {
  switchDisabled: boolean;
  showAllow: boolean;
  chatReplyDisabled: boolean;
} {
  const { enabled, permission } = state.desktop;
  return {
    switchDisabled: permission === 'unsupported',
    showAllow: enabled && permission === 'default',
    chatReplyDisabled: !enabled,
  };
}

/** invariant: a box for a channel that is not connected reads off, whatever is stored. */
export function channelBox(
  stored: boolean,
  connected: boolean
): { checked: boolean; disabled: boolean } {
  return { checked: connected && stored, disabled: !connected };
}

export function overrideRow<K extends RunEvent | PauseEvent>(
  prefs: NotificationPrefs,
  agentId: string,
  event: K
): {
  overridden: boolean;
  effective: NonNullable<AgentNotificationOverride[K]> | NotificationPrefs[K];
} {
  const override = prefs.agentOverrides[agentId]?.[event];
  return { overridden: override !== undefined, effective: override ?? prefs[event] };
}

/** example: "3 of 6 in the app", plus Outlook/WebEx when any is on. */
export function connectorSummary(
  prefs: NotificationPrefs,
  row: ConnectorRow
): { appOn: number; total: number; anyExtraChannel: boolean } {
  const deliveries = row.categories.map((category) =>
    deliveryForCategory(prefs, row.key, category)
  );
  return {
    appOn: deliveries.filter((delivery) => delivery.app).length,
    total: row.categories.length,
    anyExtraChannel: deliveries.some((delivery) => delivery.email || delivery.webex),
  };
}

const CATEGORY_LABEL: Record<string, string> = {
  created: 'Creates something',
  sent: 'Sends something',
  updated: 'Updates something',
  deleted: 'Deletes something',
  scheduled: 'Schedules something',
  other: 'Anything else',
};

const CATEGORY_HINT: Record<string, string> = {
  other: 'No specific wording yet — off to start with, like today.',
};

export function categoryLabel(category: string): { label: string; hint: string | null } {
  return { label: CATEGORY_LABEL[category] ?? category, hint: CATEGORY_HINT[category] ?? null };
}

/**
 * invariant: one row per capability key, categories in `order`. 'other' is
 * always offered, as the catch-all. A connector with no curated acts is left
 * out: there is nothing to decide yet.
 */
export function notificationConnectorRows(
  catalog: readonly { capabilityKey: string; label: string }[],
  acts: readonly { connector: string; acts: readonly { category: string }[] }[],
  order: readonly string[]
): ConnectorRow[] {
  const actsByKey = new Map(acts.map((group) => [group.connector, group.acts]));
  const seen = new Set<string>();
  return catalog
    .filter((entry) => {
      if (seen.has(entry.capabilityKey)) return false;
      seen.add(entry.capabilityKey);
      return actsByKey.has(entry.capabilityKey);
    })
    .map((entry) => {
      const present = new Set(actsByKey.get(entry.capabilityKey)?.map((act) => act.category));
      return {
        key: entry.capabilityKey,
        label: entry.label,
        categories: order.filter((category) => category === 'other' || present.has(category)),
      };
    });
}
