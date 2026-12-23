/**
 * The notification preferences on the Preferences page, as a person
 * changes them. notifications.spec.ts's "acts enumerated per connector"
 * check is here now (the rows the page lays out, from the real act
 * catalog), with the switches' rules no spec checked.
 */

import { ACT_CATEGORIES, actsByConnector } from '@renkei/tool-outcomes';
import { DEFAULT_NOTIFICATION_PREFS, type NotificationPrefs } from '@renkei/user-prefs/prefs';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import {
  categoryLabel,
  channelBox,
  connectorSummary,
  desktopView,
  initPreferences,
  notificationConnectorRows,
  overrideRow,
  preferencesReducer,
  GROUP_FIELDS,
  canSaveGroup,
  groupDirty,
  groupSaveRequest,
  groupSaveView,
  NOTIFICATION_GROUPS,
  type ConnectorRow,
  type PreferencesAction,
  type PreferencesState,
} from './preferences-form.model';

const fresh = (prefs: NotificationPrefs = DEFAULT_NOTIFICATION_PREFS): PreferencesState =>
  initPreferences({ initial: prefs, agents: [{ id: 'agent-1' }, { id: 'agent-2' }] });

const run = (actions: PreferencesAction[], state = fresh()) =>
  actions.reduce(preferencesReducer, state);

const JIRA: ConnectorRow = {
  key: 'jira',
  label: 'Jira',
  categories: ['created', 'updated', 'other'],
};

describe('the connectors and their kinds of act', () => {
  const rows = notificationConnectorRows(CONNECTOR_CATALOG, actsByConnector(), ACT_CATEGORIES);
  const byLabel = (label: string) => rows.find((row) => row.label === label);

  it('lists everyday Jira’s acts as creates, updates and anything else', () => {
    const jira = byLabel('Jira');
    expect(jira?.categories).toEqual(expect.arrayContaining(['created', 'updated', 'other']));
    expect(jira?.categories.map((category) => categoryLabel(category).label)).toEqual(
      expect.arrayContaining(['Creates something', 'Updates something', 'Anything else'])
    );
  });

  it('lists Outlook’s sends', () => {
    expect(byLabel('Outlook')?.categories).toContain('sent');
  });

  it('gives each capability key one row, every row its catch-all last', () => {
    const keys = rows.map((row) => row.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of rows) expect(row.categories[row.categories.length - 1]).toBe('other');
  });

  it('shares one row between connectors with one key, and drops a connector with no acts', () => {
    expect(
      notificationConnectorRows(
        [
          { capabilityKey: 'jira', label: 'Jira' },
          { capabilityKey: 'jira', label: 'Jira Service Management' },
          { capabilityKey: 'quiet', label: 'Quiet' },
        ],
        [{ connector: 'jira', acts: [{ category: 'updated' }, { category: 'created' }] }],
        ['created', 'sent', 'updated', 'other']
      )
    ).toEqual([{ key: 'jira', label: 'Jira', categories: ['created', 'updated', 'other'] }]);
  });

  it('names each kind, with a hint only for the catch-all', () => {
    expect(categoryLabel('sent')).toEqual({ label: 'Sends something', hint: null });
    expect(categoryLabel('other').hint).toMatch(/off to start with/);
    expect(categoryLabel('mystery')).toEqual({ label: 'mystery', hint: null });
  });
});

describe('a connector’s switches', () => {
  it('one channel of one kind changes alone, stored whole', () => {
    const { prefs } = run([
      {
        type: 'categoryChannel',
        connector: 'jira',
        category: 'created',
        channel: 'email',
        on: true,
      },
    ]);
    expect(prefs.acts.jira).toEqual({ created: { app: true, email: true, webex: false } });
  });

  it('the catch-all starts off in the app; the curated kinds on', () => {
    const summary = connectorSummary(DEFAULT_NOTIFICATION_PREFS, JIRA);
    expect(summary).toEqual({ appOn: 2, total: 3, anyExtraChannel: false });
  });

  it('"all" for a channel sets it on every kind, leaving the other channels as they were', () => {
    const { prefs } = run([
      {
        type: 'categoryChannel',
        connector: 'jira',
        category: 'created',
        channel: 'webex',
        on: true,
      },
      { type: 'wholeConnector', row: JIRA, channel: 'app', on: true },
    ]);
    expect(prefs.acts.jira).toEqual({
      created: { app: true, email: false, webex: true },
      updated: { app: true, email: false, webex: false },
      other: { app: true, email: false, webex: false },
    });
    expect(connectorSummary(prefs, JIRA)).toEqual({ appOn: 3, total: 3, anyExtraChannel: true });
  });

  it('a box for an unconnected channel reads off and cannot change, whatever is stored', () => {
    expect(channelBox(true, false)).toEqual({ checked: false, disabled: true });
    expect(channelBox(true, true)).toEqual({ checked: true, disabled: false });
    expect(channelBox(false, true)).toEqual({ checked: false, disabled: false });
  });
});

describe('events and pauses', () => {
  it('a run event’s channel changes alone', () => {
    const { prefs } = run([
      { type: 'deliveryChannel', event: 'runFailed', channel: 'webex', on: true },
    ]);
    expect(prefs.runFailed).toEqual({ ...DEFAULT_NOTIFICATION_PREFS.runFailed, webex: true });
    expect(prefs.runFinished).toEqual(DEFAULT_NOTIFICATION_PREFS.runFinished);
  });

  it('a pause can also page by email, with the app card untouched', () => {
    const { prefs } = run([
      { type: 'pauseChannel', event: 'approvalNeeded', channel: 'email', on: true },
    ]);
    expect(prefs.approvalNeeded).toEqual({
      ...DEFAULT_NOTIFICATION_PREFS.approvalNeeded,
      email: true,
    });
  });

  it('pop-ups, their corner, chat replies and where a click lands are plain switches', () => {
    const { prefs } = run([
      { type: 'toastsEnabled', on: false },
      { type: 'toastCorner', corner: 'bottom-left' },
      { type: 'chatReplyDesktop', on: true },
      { type: 'openInSourceApp', on: false },
    ]);
    expect(prefs).toMatchObject({
      toastsEnabled: false,
      toastCorner: 'bottom-left',
      chatReplyDesktop: true,
      openInSourceApp: false,
    });
  });
});

describe('per-agent overrides', () => {
  it('the picker starts on the first bot', () => {
    expect(fresh().overrideAgentId).toBe('agent-1');
    expect(
      initPreferences({ initial: DEFAULT_NOTIFICATION_PREFS, agents: [] }).overrideAgentId
    ).toBe('');
  });

  it('without an override a bot shows the general preference, locked', () => {
    const row = overrideRow(DEFAULT_NOTIFICATION_PREFS, 'agent-1', 'runFinished');
    expect(row).toEqual({ overridden: false, effective: DEFAULT_NOTIFICATION_PREFS.runFinished });
  });

  it('switching an override on starts it as a copy of the general preference', () => {
    const { prefs } = run([
      { type: 'deliveryChannel', event: 'runFinished', channel: 'email', on: true },
      { type: 'overrideToggled', agentId: 'agent-1', event: 'runFinished', on: true },
    ]);
    expect(prefs.agentOverrides['agent-1'].runFinished).toEqual(prefs.runFinished);
  });

  it('an override’s channel changes the bot, not the general preference', () => {
    const { prefs } = run([
      { type: 'overrideToggled', agentId: 'agent-1', event: 'runFailed', on: true },
      {
        type: 'overrideChannel',
        agentId: 'agent-1',
        event: 'runFailed',
        channel: 'webex',
        on: true,
      },
    ]);
    expect(overrideRow(prefs, 'agent-1', 'runFailed').effective.webex).toBe(true);
    expect(prefs.runFailed.webex).toBe(false);
  });

  it('a channel press on a bot with no override changes nothing', () => {
    const before = fresh();
    const after = preferencesReducer(before, {
      type: 'overrideChannel',
      agentId: 'agent-1',
      event: 'runFailed',
      channel: 'webex',
      on: true,
    });
    expect(after.prefs).toEqual(before.prefs);
  });

  it('a pause override works the same way', () => {
    const { prefs } = run([
      { type: 'overrideToggled', agentId: 'agent-2', event: 'questionAsked', on: true },
      {
        type: 'overridePauseChannel',
        agentId: 'agent-2',
        event: 'questionAsked',
        channel: 'email',
        on: true,
      },
    ]);
    expect(prefs.agentOverrides['agent-2'].questionAsked?.email).toBe(true);
  });

  it('switching the last override off removes the bot’s entry altogether', () => {
    const { prefs } = run([
      { type: 'overrideToggled', agentId: 'agent-1', event: 'runFailed', on: true },
      { type: 'overrideToggled', agentId: 'agent-1', event: 'runStarted', on: true },
      { type: 'overrideToggled', agentId: 'agent-1', event: 'runFailed', on: false },
    ]);
    expect(Object.keys(prefs.agentOverrides['agent-1'])).toEqual(['runStarted']);
    const cleared = run(
      [{ type: 'overrideToggled', agentId: 'agent-1', event: 'runStarted', on: false }],
      { ...fresh(), prefs }
    );
    expect(cleared.prefs.agentOverrides).toEqual({});
  });

  it('picking another bot shows its overrides', () => {
    expect(run([{ type: 'overrideAgentPicked', agentId: 'agent-2' }]).overrideAgentId).toBe(
      'agent-2'
    );
  });
});

describe('each card saves on its own', () => {
  it('every notification field belongs to exactly one card', () => {
    const fields = Object.values(GROUP_FIELDS).flat();
    expect(new Set(fields).size).toBe(fields.length);
    expect([...fields].sort()).toEqual(Object.keys(fresh().prefs).sort());
  });

  it('an untouched card carries no Save', () => {
    const state = fresh();
    for (const group of NOTIFICATION_GROUPS) {
      expect(groupSaveView(state, group).show).toBe(false);
      expect(canSaveGroup(state, group)).toBe(false);
    }
  });

  it('a change shows Save on its own card only', () => {
    const state = run([{ type: 'toastsEnabled', on: false }]);
    expect(groupSaveView(state, 'popups')).toEqual({ show: true, label: 'Save', message: null });
    expect(canSaveGroup(state, 'popups')).toBe(true);
    expect(groupSaveView(state, 'runs').show).toBe(false);
    expect(groupSaveView(state, 'browser').show).toBe(false);
  });

  it('changing something back to how it was saved takes the Save away again', () => {
    const on = fresh().prefs.toastsEnabled;
    const state = run([
      { type: 'toastsEnabled', on: !on },
      { type: 'toastsEnabled', on },
    ]);
    expect(groupSaveView(state, 'popups').show).toBe(false);
  });

  it("sends a patch of only that card's fields: another card's unsaved changes stay out", () => {
    const before = fresh().prefs;
    const state = run([
      { type: 'toastsEnabled', on: !before.toastsEnabled },
      { type: 'deliveryChannel', event: 'runStarted', channel: 'app', on: !before.runStarted.app },
    ]);
    expect(groupSaveRequest(state, 'popups')).toEqual({
      notifications: { toastsEnabled: !before.toastsEnabled, toastCorner: before.toastCorner },
    });
  });

  it('saves the Fabric definition setting with the batch jobs card it sits on', () => {
    const state = run([
      { type: 'deliveryChannel', event: 'fabricDefinitionReady', channel: 'email', on: true },
    ]);
    expect(groupDirty(state, 'batch')).toBe(true);
    expect(groupSaveRequest(state, 'batch').notifications.fabricDefinitionReady).toEqual({
      app: true,
      email: true,
      webex: false,
    });
  });

  it('deployments start on for what needs someone: a failed deploy, a failed, stopped or unhealthy application', () => {
    const { prefs } = run([]);
    expect(
      [prefs.deploymentFailed, prefs.appFailed, prefs.appStopped, prefs.appUnhealthy].map(
        (delivery) => delivery.app
      )
    ).toEqual([true, true, true, true]);
    expect(
      [prefs.deploymentSucceeded, prefs.appLate, prefs.appRecovered].map((delivery) => delivery.app)
    ).toEqual([false, false, false]);
  });

  it('a watched pull request is on until switched off, and saves with the Deployments card', () => {
    expect(run([]).prefs.pullRequestWatched).toEqual({ app: true, email: false, webex: false });
    const state = run([
      { type: 'deliveryChannel', event: 'pullRequestWatched', channel: 'app', on: false },
    ]);
    expect(groupSaveRequest(state, 'deployments').notifications.pullRequestWatched).toEqual({
      app: false,
      email: false,
      webex: false,
    });
  });

  it('a deployment setting saves with the Deployments card, and only that card', () => {
    const state = run([
      { type: 'deliveryChannel', event: 'appLate', channel: 'app', on: true },
      { type: 'deliveryChannel', event: 'deploymentFailed', channel: 'email', on: true },
    ]);
    expect(groupDirty(state, 'deployments')).toBe(true);
    expect(groupDirty(state, 'batch')).toBe(false);
    const sent = groupSaveRequest(state, 'deployments').notifications;
    expect(sent.appLate).toEqual({ app: true, email: false, webex: false });
    expect(sent.deploymentFailed).toEqual({ app: true, email: true, webex: false });
    expect(Object.keys(sent).sort()).toEqual([
      'appFailed',
      'appLate',
      'appRecovered',
      'appStopped',
      'appUnhealthy',
      'deploymentFailed',
      'deploymentSucceeded',
      'pullRequestWatched',
    ]);
  });

  it('sends the same patch however often it is pressed', () => {
    const state = run([{ type: 'toastsEnabled', on: false }]);
    const sent = groupSaveRequest(state, 'popups');
    const after = run(
      [
        { type: 'saveSent', group: 'popups' },
        { type: 'saved', group: 'popups', sent: sent.notifications },
      ],
      state
    );
    expect(groupSaveRequest(after, 'popups')).toEqual(sent);
  });

  it('reads Saving…, then Saved. on that card, which then has nothing left to save', () => {
    const changed = run([{ type: 'toastCorner', corner: 'bottom-left' }]);
    const sent = groupSaveRequest(changed, 'popups').notifications;
    const saving = run([{ type: 'saveSent', group: 'popups' }], changed);
    expect(groupSaveView(saving, 'popups').label).toBe('Saving…');
    const saved = run([{ type: 'saved', group: 'popups', sent }], saving);
    expect(groupSaveView(saved, 'popups')).toEqual({ show: true, label: 'Save', message: 'saved' });
    expect(groupDirty(saved, 'popups')).toBe(false);
    expect(canSaveGroup(saved, 'popups')).toBe(false);
  });

  it("one card's save leaves another card's unsaved changes unsaved", () => {
    const before = fresh().prefs;
    let state = run([
      { type: 'toastsEnabled', on: !before.toastsEnabled },
      { type: 'chatReplyDesktop', on: !before.chatReplyDesktop },
    ]);
    const sent = groupSaveRequest(state, 'popups').notifications;
    state = run(
      [
        { type: 'saveSent', group: 'popups' },
        { type: 'saved', group: 'popups', sent },
      ],
      state
    );
    expect(groupDirty(state, 'popups')).toBe(false);
    expect(groupDirty(state, 'browser')).toBe(true);
  });

  it('a refused save says so on its card and keeps the changes to try again', () => {
    const state = run([
      { type: 'toastsEnabled', on: false },
      { type: 'saveSent', group: 'popups' },
      { type: 'saveFailed', group: 'popups' },
    ]);
    expect(groupSaveView(state, 'popups').message).toBe('failed');
    expect(canSaveGroup(state, 'popups')).toBe(true);
  });

  it('cards save side by side: one saving does not hold another back, but a card saving waits for itself', () => {
    const before = fresh().prefs;
    const state = run([
      { type: 'toastsEnabled', on: !before.toastsEnabled },
      { type: 'chatReplyDesktop', on: !before.chatReplyDesktop },
      { type: 'saveSent', group: 'popups' },
    ]);
    expect(canSaveGroup(state, 'browser')).toBe(true);
    expect(canSaveGroup(state, 'popups')).toBe(false);
  });

  it("a change takes its own card's Saved. away, and leaves another card's", () => {
    let state = run([
      { type: 'toastsEnabled', on: false },
      { type: 'chatReplyDesktop', on: true },
    ]);
    for (const group of ['popups', 'browser'] as const) {
      const sent = groupSaveRequest(state, group).notifications;
      state = run(
        [
          { type: 'saveSent', group },
          { type: 'saved', group, sent },
        ],
        state
      );
    }
    state = run([{ type: 'openInSourceApp', on: !state.prefs.openInSourceApp }], state);
    expect(groupSaveView(state, 'browser').message).toBeNull();
    expect(groupSaveView(state, 'popups').message).toBe('saved');
  });

  it('an override change belongs to the Bot overrides card', () => {
    const state = run([{ type: 'overrideToggled', agentId: 'a1', event: 'runFailed', on: true }]);
    expect(groupDirty(state, 'overrides')).toBe(true);
    expect(groupDirty(state, 'runs')).toBe(false);
  });
});

describe('browser notifications on this device', () => {
  it('reads this browser’s switch and permission once mounted', () => {
    const state = run([{ type: 'desktopRead', enabled: true, permission: 'granted' }]);
    expect(state.desktop).toEqual({ enabled: true, permission: 'granted', subscribeError: false });
  });

  it('turns on only when the browser allows it and the server hears about the device', () => {
    expect(run([{ type: 'desktopEnableAnswered', outcome: 'granted' }]).desktop).toEqual({
      enabled: true,
      permission: 'granted',
      subscribeError: false,
    });
  });

  it('stays off when the browser blocks it, and says so', () => {
    expect(run([{ type: 'desktopEnableAnswered', outcome: 'denied' }]).desktop).toEqual({
      enabled: false,
      permission: 'denied',
      subscribeError: false,
    });
  });

  it('stays off when the server never heard about the device, with its own sentence', () => {
    expect(run([{ type: 'desktopEnableAnswered', outcome: 'subscribe-failed' }]).desktop).toEqual({
      enabled: false,
      permission: 'granted',
      subscribeError: true,
    });
  });

  it('a browser that cannot show them disables the switch', () => {
    const state = run([{ type: 'desktopEnableAnswered', outcome: 'unsupported' }]);
    expect(desktopView(state).switchDisabled).toBe(true);
  });

  it('switching off clears the subscription error', () => {
    const state = run([
      { type: 'desktopEnableAnswered', outcome: 'subscribe-failed' },
      { type: 'desktopOff' },
    ]);
    expect(state.desktop).toMatchObject({ enabled: false, subscribeError: false });
  });

  it('offers "Allow notifications" when the switch is on but the browser went back to asking', () => {
    const drifted = run([{ type: 'desktopRead', enabled: true, permission: 'default' }]);
    expect(desktopView(drifted).showAllow).toBe(true);
    const allowed = run([{ type: 'permissionAnswered', permission: 'granted' }], drifted);
    expect(desktopView(allowed).showAllow).toBe(false);
    expect(
      desktopView(run([{ type: 'desktopRead', enabled: false, permission: 'default' }])).showAllow
    ).toBe(false);
  });

  it('a re-check of the subscription sets or clears its error', () => {
    expect(run([{ type: 'subscriptionChecked', ok: false }]).desktop.subscribeError).toBe(true);
    expect(run([{ type: 'subscriptionChecked', ok: true }]).desktop.subscribeError).toBe(false);
  });

  it('chat-reply pop-ups need the switch on', () => {
    expect(desktopView(fresh()).chatReplyDisabled).toBe(true);
    expect(
      desktopView(run([{ type: 'desktopEnableAnswered', outcome: 'granted' }])).chatReplyDisabled
    ).toBe(false);
  });
});
