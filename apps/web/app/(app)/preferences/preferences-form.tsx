'use client';

import { useEffect, useReducer, type ReactNode } from 'react';
// The PURE half of the package, not its index: the index reaches the
// database, and a client component that pulls it in drags `pg` — and then
// `dns` — into the browser bundle. That split is what prefs.ts is for.
import {
  deliveryForCategory,
  type NotificationPrefs,
  type BatchEvent,
  type DeliveryPrefs,
  type ToastCorner,
} from '@renkei/user-prefs/prefs';
import ConnectorIcon from '@/components/connector-icon';
import {
  getDesktopNotificationsEnabled,
  setDesktopNotificationsEnabled,
} from '@/lib/desktop-notifications-storage';
import {
  enableDesktopNotifications,
  disableDesktopNotifications,
  ensurePushSubscription,
} from '@/lib/push-subscription';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { withFind } from '@/lib/app-places';
import { reportFetchFailure } from '@/lib/fetch-json';
import { clientLogger } from '@/lib/client-logger';
import {
  categoryLabel,
  channelBox,
  connectorSummary,
  desktopView,
  initPreferences,
  overrideRow,
  preferencesReducer,
  canSaveGroup,
  groupSaveRequest,
  groupSaveView,
  type NotificationGroup,
  type PreferencesState,
  type ChannelAvailability,
  type ConnectorRow,
  type DeliveryEvent,
  type PauseEvent,
  type RunEvent,
  type DeploymentEvent,
} from './preferences-form.model';
import { buttonClass, cardClass, fieldClass } from '@renkei/ui';

/**
 * What to be told about, and where.
 *
 * ## Three channels, not one
 *
 * Everything used to have one switch: on in the app, or nothing. Now an
 * event can reach someone in the app, by Outlook email, or by a WebEx
 * message — three independent booleans wherever a choice makes sense.
 * Outlook and WebEx both start OFF for everyone and stay that way until
 * turned on by hand; nobody is opted into a new inbox arrival by a
 * migration.
 *
 * ## Approvals and questions are not really optional
 *
 * A run pauses behind that card — it is not news, it is the thing the run
 * is waiting on — so the App column for these two rows is a fixed "Always"
 * rather than a checkbox. Only Outlook and WebEx are a real choice: "also
 * page me while it waits."
 *
 * ## Category, not per-act, for "things your agents do"
 *
 * A version of this page once offered a checkbox per ACT — "Commented on
 * an issue", "Attached a file" — which was fine for one channel and one
 * connector's worth of acts on screen at once. Multiplied by three
 * channels and summed across eleven connectors it stopped being something
 * a person could scan, let alone decide. What survives per-act is the App
 * column, since that already existed and nobody asked for it to get
 * coarser; Outlook and WebEx step back to the CATEGORY every act already
 * belongs to (created / sent / updated / deleted / scheduled, plus the
 * "anything else" catch-all) — five or six rows per connector instead of
 * dozens.
 *
 * ## Connector-gated, not just preference-gated
 *
 * Outlook and WebEx only work when there is a personal grant behind them
 * with the right permission (Mail.Send; spark:messages_write and its
 * friends for a WebEx note). `channels` carries that from the server —
 * decrypting nothing, just the plaintext granted-scopes column — so an
 * unusable checkbox reads as unusable, with a link to go connect it,
 * rather than a preference that silently never fires.
 *
 * ## What is stored
 *
 * `prefs.acts[connector][category]` is a `{app, email, webex}` triple. An
 * explicit choice is stored even when it matches the default: the default
 * can change, and somebody who chose should not be quietly moved when it
 * does.
 *
 * ## The one thing this page MUST say out loud
 *
 * Preferences apply when a notification is WRITTEN, so switching
 * something on is not retroactive. Without that sentence the first person
 * to flip a switch and find yesterday still empty reads it as a bug.
 */

/** Both corners, typed without an assertion. */
const TOAST_CORNERS: readonly ToastCorner[] = ['bottom-left', 'bottom-right'];

interface AgentOption {
  id: string;
  name: string;
}

/** The four run/edit events, all `{app, email, webex}`, all in one table. */
const RUN_EVENTS = [
  ['runStarted', 'A task starts', 'Frequent, and rarely the interesting part.'],
  ['runFinished', 'A task finishes', null],
  ['runFailed', 'A task fails', null],
  [
    'agentEditedByOthers',
    'Someone edits a shared bot of yours',
    'People you granted access to; edits land in the audit trail either way.',
  ],
] as const satisfies readonly [key: RunEvent, label: string, hint: string | null][];

/**
 * Pull requests a person's chats watch
 * (apps/worker/src/handlers/pr-notice.ts), and deployments and application
 * health, for the code spaces they own or were given
 * (apps/worker/src/deployments/changes.ts). Shown
 * only to someone with a Bitbucket or GitHub connection.
 */
const DEPLOYMENT_EVENTS = [
  [
    'pullRequestWatched',
    'A watched pull request changes',
    'One a chat of yours is watching: its pipeline ends, someone reviews it, or it is merged or declined.',
  ],
  ['deploymentFailed', 'A deployment fails', 'A pipeline’s deploy step reported that it failed.'],
  ['deploymentSucceeded', 'A deployment succeeds', null],
  ['appFailed', 'An application fails', 'It missed three health check-ins in a row.'],
  ['appStopped', 'An application stops', 'It said it was stopping, and has not checked in since.'],
  ['appUnhealthy', 'An application is unhealthy', 'It checked in as degraded or with an error.'],
  [
    'appLate',
    'An application may be failing',
    'One health check-in is overdue — it has not failed yet.',
  ],
  ['appRecovered', 'An application is healthy again', 'After any of the above.'],
] as const satisfies readonly [key: DeploymentEvent, label: string, hint: string | null][];

/**
 * The three batch-job events, `{app, email, webex}` like a run event, but
 * in their own table: a batch has no agent, so nothing here is overridable
 * per agent, and the wording is about jobs and files rather than runs.
 */
const BATCH_EVENTS = [
  ['batchStarted', 'A batch job starts', 'The moment it begins working through its items.'],
  [
    'batchFinished',
    'A batch job finishes',
    'Every item done — including a batch where some items failed; the counts are in the notification.',
  ],
  ['batchFailed', 'A batch job fails', 'It stopped before its items, or every item failed.'],
  [
    'fabricDefinitionReady',
    'A Fabric definition you asked for arrives',
    'A notebook or pipeline Fabric took a while to hand over — only when you have left its page.',
  ],
] as const satisfies readonly [
  key: BatchEvent | 'fabricDefinitionReady',
  label: string,
  hint: string | null,
][];

/**
 * The two sharing events, `{app, email, webex}` like a run event, but not
 * per-agent overridable — a share isn't scoped to one agent's runs.
 */
const SHARE_EVENTS = [
  ['chatShared', 'Someone shares a chat with you', null],
  ['agentShared', 'Someone shares a bot with you', null],
] as const satisfies readonly [
  key: 'chatShared' | 'agentShared',
  label: string,
  hint: string | null,
][];

/** The two pause events, `{email, webex}` — the App card is always on. */
const PAUSE_EVENTS = [
  [
    'approvalNeeded' as const,
    'A bot needs your approval',
    'Something it wants to do needs a yes or no from you.',
  ],
  [
    'questionAsked' as const,
    'A bot has a question for you',
    'It hit a fork it can’t resolve on its own.',
  ],
] as const;

/** A locked "this is always on" pill, for the App column of a pause row. */
function AlwaysPill(): ReactNode {
  return (
    <span
      title="A waiting task needs this card — it can't be turned off here."
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:bg-blue-950 dark:text-blue-300"
    >
      <svg
        width="9"
        height="9"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={3.5}
      >
        <path d="M6 12l4 4 8-8" />
      </svg>
      Always
    </span>
  );
}

/** The line under a table explaining why Outlook/WebEx are greyed out. */
function ChannelHints({ channels }: { channels: ChannelAvailability }): ReactNode {
  const missing: { label: string; anchor: string }[] = [];
  if (!channels.outlook) missing.push({ label: 'Outlook', anchor: 'microsoft' });
  if (!channels.webex) missing.push({ label: 'WebEx', anchor: 'webex' });
  if (missing.length === 0) return null;
  return (
    <div className="space-y-1 border-t border-gray-100 px-4 py-2.5 text-xs text-gray-500 dark:border-gray-900 dark:text-gray-400">
      {missing.map((channel) => (
        <p key={channel.label} className="flex flex-wrap items-center gap-1.5">
          <span>{`${channel.label} isn’t connected with permission to send, so its boxes stay off.`}</span>
          <a
            href={withFind(`/preferences/connectors#connector-${channel.anchor}`, channel.label)}
            className="font-medium text-blue-600 hover:underline dark:text-blue-400"
          >
            {`Connect ${channel.label} →`}
          </a>
        </p>
      ))}
    </div>
  );
}

/**
 * A card's own Save, at its foot: there only once the card has changes
 * (or a save to report).
 */
function GroupSave({
  group,
  state,
  onSave,
  inset = false,
}: {
  group: NotificationGroup;
  state: PreferencesState;
  onSave: (group: NotificationGroup) => Promise<void>;
  /** The card keeps its padding inside its parts, so the row brings its own. */
  inset?: boolean;
}): ReactNode {
  const view = groupSaveView(state, group);
  if (!view.show) return null;
  return (
    <div className={`flex flex-wrap items-center gap-3 ${inset ? 'px-4 pb-4 pt-3' : 'mt-4'}`}>
      <button
        type="button"
        onClick={() => void onSave(group)}
        disabled={!canSaveGroup(state, group)}
        className={buttonClass()}
      >
        {view.label}
      </button>
      {view.message === 'saved' ? (
        <span role="status" className="text-sm text-green-700 dark:text-green-400">
          Saved.
        </span>
      ) : null}
      {view.message === 'failed' ? (
        <span role="alert" className="text-sm text-red-600 dark:text-red-400">
          Could not save.
        </span>
      ) : null}
    </div>
  );
}

export default function PreferencesForm({
  connectors,
  channels,
  deployments,
  initial,
  agents,
  isOperator = false,
}: {
  /** An administrator also chooses what to be told of people's reports and ratings. */
  isOperator?: boolean;
  connectors: ConnectorRow[];
  channels: ChannelAvailability;
  /** Whether the person has a Bitbucket or GitHub connection: the Deployments card is theirs only then. */
  deployments: boolean;
  initial: NotificationPrefs;
  agents: AgentOption[];
}) {
  // Everything the form decides lives in preferences-form.model.ts.
  const [state, dispatch] = useReducer(preferencesReducer, { initial, agents }, initPreferences);
  const { prefs, overrideAgentId } = state;
  const { enabled: desktopEnabled, permission, subscribeError } = state.desktop;
  const desktop = desktopView(state);

  /*
    The browser's side of the desktop-notification deal, and the person's —
    both read in an effect, not during render: this component is
    server-rendered first, where neither `Notification` nor `localStorage`
    exists, and guessing would only trade a crash for a hydration mismatch.
    Until the effect runs the card renders in its supported shape — the
    flash is one frame, and only on browsers where the pessimistic shape
    would have been wrong anyway.

    The opt-in itself lives in THIS browser's localStorage rather than the
    synced `prefs` object: `Notification.permission` is per-browser, so a
    database row could never be more than a claim about a device it isn't
    running on. Reading it here means this switch shows what this browser
    actually has, not what some other one decided.

    'unsupported' covers the browsers with no Notification global at all —
    iOS Safari outside an installed web app being the one people will
    actually meet.
  */
  useEffect(() => {
    dispatch({
      type: 'desktopRead',
      enabled: getDesktopNotificationsEnabled(),
      permission: 'Notification' in window ? Notification.permission : 'unsupported',
    });
  }, []);

  /*
    Flipping the switch ON is the moment permission is normally asked for,
    and the moment this device actually subscribes and tells the server.
    The reducer keeps the switch off unless both worked.
  */
  async function toggleDesktop(on: boolean) {
    if (!on) {
      dispatch({ type: 'desktopOff' });
      setDesktopNotificationsEnabled(false);
      void disableDesktopNotifications();
      return;
    }
    const outcome = await enableDesktopNotifications();
    dispatch({ type: 'desktopEnableAnswered', outcome });
    setDesktopNotificationsEnabled(outcome === 'granted');
  }

  /**
   * The retrigger next to the switch: for when the switch already reads on
   * but the browser's own answer has drifted back to "ask" — reset from
   * site settings, most likely — so nothing has actually been firing.
   * Distinct from `toggleDesktop` because unchecking and rechecking the box
   * is not obviously how you'd fix that, and the box never changes here.
   */
  async function retryPermission() {
    if (Notification.permission === 'default') {
      let current: NotificationPermission;
      try {
        current = await Notification.requestPermission();
      } catch (error) {
        clientLogger.warn('preferences', 'notification permission request failed', error);
        current = 'denied';
      }
      dispatch({ type: 'permissionAnswered', permission: current });
      if (current !== 'granted') return;
    }
    dispatch({ type: 'subscriptionChecked', ok: await ensurePushSubscription() });
  }

  const setCategoryChannel = (
    connector: string,
    category: string,
    channel: keyof DeliveryPrefs,
    on: boolean
  ) => dispatch({ type: 'categoryChannel', connector, category, channel, on });
  const setWholeConnector = (row: ConnectorRow, channel: keyof DeliveryPrefs, on: boolean) =>
    dispatch({ type: 'wholeConnector', row, channel, on });
  const setPauseChannel = (event: PauseEvent, channel: 'email' | 'webex', on: boolean) =>
    dispatch({ type: 'pauseChannel', event, channel, on });
  const setDeliveryChannel = (event: DeliveryEvent, channel: keyof DeliveryPrefs, on: boolean) =>
    dispatch({ type: 'deliveryChannel', event, channel, on });
  const deliveryOverrideOf = (agentId: string, event: RunEvent) => {
    const row = overrideRow(prefs, agentId, event);
    return row.overridden ? row.effective : undefined;
  };
  const pauseOverrideOf = (agentId: string, event: PauseEvent) => {
    const row = overrideRow(prefs, agentId, event);
    return row.overridden ? row.effective : undefined;
  };
  const toggleDeliveryOverride = (agentId: string, event: RunEvent, on: boolean) =>
    dispatch({ type: 'overrideToggled', agentId, event, on });
  const togglePauseOverride = (agentId: string, event: PauseEvent, on: boolean) =>
    dispatch({ type: 'overrideToggled', agentId, event, on });
  const setOverrideChannel = (
    agentId: string,
    event: RunEvent,
    channel: keyof DeliveryPrefs,
    on: boolean
  ) => dispatch({ type: 'overrideChannel', agentId, event, channel, on });
  const setOverridePauseChannel = (
    agentId: string,
    event: PauseEvent,
    channel: 'email' | 'webex',
    on: boolean
  ) => dispatch({ type: 'overridePauseChannel', agentId, event, channel, on });

  /** One card's Save: a patch of only its own fields, merged in by the server. */
  async function saveGroup(group: NotificationGroup) {
    const body = groupSaveRequest(state, group);
    dispatch({ type: 'saveSent', group });
    try {
      const response = await fetch(`/api/preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok)
        reportFetchFailure(
          'PATCH',
          '/api/preferences',
          response.status,
          `Request failed (${response.status})`
        );
      dispatch(
        response.ok
          ? { type: 'saved', group, sent: body.notifications }
          : { type: 'saveFailed', group }
      );
    } catch (error) {
      reportFetchFailure('PATCH', '/api/preferences', 0, 'Could not reach the server', error);
      dispatch({ type: 'saveFailed', group });
    }
  }

  const anchor = useCoachAnchor('prefs-notifications');
  return (
    <div className="space-y-6">
      {/*
        One named group, not three loose cards. `aria-labelledby` makes the
        grouping real for a screen reader rather than a visual accident of
        where the rule sits.
      */}
      <section aria-labelledby="notifications-heading" className="space-y-3" {...anchor}>
        <div className="border-b border-gray-200 pb-2 dark:border-gray-800">
          <h2 id="notifications-heading" className="text-lg font-semibold">
            Notifications
          </h2>
          <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
            What Renkei tells you about, and how it reaches you. Everything below feeds the
            notifications page. Each card saves on its own, and applies from then on: switching
            something on does not fill in what already happened.
          </p>
        </div>

        <section id="notify-runs" className={`${cardClass('none')} scroll-mt-28`}>
          <div className="p-4 pb-3">
            <h3 className="font-semibold">Bot tasks</h3>
            <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
              When a bot of yours starts and stops — and when someone you shared one with changes
              it. Outlook and WebEx are unlikely choices here, but they&rsquo;re yours to make.
            </p>
          </div>
          <div className="overflow-x-auto border-t border-gray-200 dark:border-gray-800">
            <table className="w-full min-w-[420px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-xs font-medium text-gray-500 dark:border-gray-800 dark:text-gray-400">
                  <th className="px-4 py-2 font-medium">When…</th>
                  <th className="w-20 px-2 py-2 text-center font-medium">App</th>
                  <th className="w-20 px-2 py-2 text-center font-medium">Outlook</th>
                  <th className="w-20 px-2 py-2 text-center font-medium">WebEx</th>
                </tr>
              </thead>
              <tbody>
                {RUN_EVENTS.map(([key, label, hint]) => (
                  <tr
                    key={key}
                    className="border-t border-gray-100 first:border-t-0 dark:border-gray-900"
                  >
                    <td className="px-4 py-3 align-top">
                      <span className="font-medium">{label}</span>
                      {hint ? (
                        <span className="block text-xs text-gray-500 dark:text-gray-400">
                          {hint}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        aria-label={`${label} — App`}
                        checked={prefs[key].app}
                        onChange={(event) => setDeliveryChannel(key, 'app', event.target.checked)}
                      />
                    </td>
                    <td className="px-2 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        aria-label={`${label} — Outlook`}
                        {...channelBox(prefs[key].email, channels.outlook)}
                        onChange={(event) => setDeliveryChannel(key, 'email', event.target.checked)}
                      />
                    </td>
                    <td className="px-2 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        aria-label={`${label} — WebEx`}
                        {...channelBox(prefs[key].webex, channels.webex)}
                        onChange={(event) => setDeliveryChannel(key, 'webex', event.target.checked)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ChannelHints channels={channels} />
          <GroupSave group="runs" state={state} onSave={saveGroup} inset />
        </section>

        <section id="notify-batch-jobs" className={`${cardClass('none')} scroll-mt-28`}>
          <div className="p-4 pb-3">
            <h3 className="font-semibold">Batch jobs</h3>
            <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
              When a batch of yours — a document OCR pipeline over a folder, say — starts and
              finishes. A scheduled batch tells whoever owns the schedule. Each notification says
              what kind of job it was and how many items succeeded or failed. Also: a Microsoft
              Fabric definition that arrives after you have moved on.
            </p>
          </div>
          <div className="overflow-x-auto border-t border-gray-200 dark:border-gray-800">
            <table className="w-full min-w-[420px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-xs font-medium text-gray-500 dark:border-gray-800 dark:text-gray-400">
                  <th className="px-4 py-2 font-medium">When…</th>
                  <th className="w-20 px-2 py-2 text-center font-medium">App</th>
                  <th className="w-20 px-2 py-2 text-center font-medium">Outlook</th>
                  <th className="w-20 px-2 py-2 text-center font-medium">WebEx</th>
                </tr>
              </thead>
              <tbody>
                {BATCH_EVENTS.map(([key, label, hint]) => (
                  <tr
                    key={key}
                    className="border-t border-gray-100 first:border-t-0 dark:border-gray-900"
                  >
                    <td className="px-4 py-3 align-top">
                      <span className="font-medium">{label}</span>
                      {hint ? (
                        <span className="block text-xs text-gray-500 dark:text-gray-400">
                          {hint}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        aria-label={`${label} — App`}
                        checked={prefs[key].app}
                        onChange={(event) => setDeliveryChannel(key, 'app', event.target.checked)}
                      />
                    </td>
                    <td className="px-2 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        aria-label={`${label} — Outlook`}
                        {...channelBox(prefs[key].email, channels.outlook)}
                        onChange={(event) => setDeliveryChannel(key, 'email', event.target.checked)}
                      />
                    </td>
                    <td className="px-2 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        aria-label={`${label} — WebEx`}
                        {...channelBox(prefs[key].webex, channels.webex)}
                        onChange={(event) => setDeliveryChannel(key, 'webex', event.target.checked)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ChannelHints channels={channels} />
          <GroupSave group="batch" state={state} onSave={saveGroup} inset />
        </section>

        {deployments ? (
          <section
            id="notify-deployments"

            aria-labelledby="deployments-notifications-heading"
            className={`${cardClass('none')} scroll-mt-28`}
          >
            <div className="p-4 pb-3">
              <h3 id="deployments-notifications-heading" className="font-semibold">
                Deployments and pull requests
              </h3>
              <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
                For the code spaces you own or were given: when a pipeline’s deploy step reports how
                a deployment went, and when a deployed application that sends health check-ins
                changes. Failures, stops and reported problems are on unless you switch them off,
                and so is what happens on a pull request one of your chats is watching.
              </p>
            </div>
            <div className="overflow-x-auto border-t border-gray-200 dark:border-gray-800">
              <table className="w-full min-w-[420px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-gray-200 text-left text-xs font-medium text-gray-500 dark:border-gray-800 dark:text-gray-400">
                    <th className="px-4 py-2 font-medium">When…</th>
                    <th className="w-20 px-2 py-2 text-center font-medium">App</th>
                    <th className="w-20 px-2 py-2 text-center font-medium">Outlook</th>
                    <th className="w-20 px-2 py-2 text-center font-medium">WebEx</th>
                  </tr>
                </thead>
                <tbody>
                  {DEPLOYMENT_EVENTS.map(([key, label, hint]) => (
                    <tr
                      key={key}
                      className="border-t border-gray-100 first:border-t-0 dark:border-gray-900"
                    >
                      <td className="px-4 py-3 align-top">
                        <span className="font-medium">{label}</span>
                        {hint ? (
                          <span className="block text-xs text-gray-500 dark:text-gray-400">
                            {hint}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-2 py-3 text-center align-top">
                        <input
                          type="checkbox"
                          aria-label={`${label} — App`}
                          checked={prefs[key].app}
                          onChange={(event) => setDeliveryChannel(key, 'app', event.target.checked)}
                        />
                      </td>
                      <td className="px-2 py-3 text-center align-top">
                        <input
                          type="checkbox"
                          aria-label={`${label} — Outlook`}
                          {...channelBox(prefs[key].email, channels.outlook)}
                          onChange={(event) =>
                            setDeliveryChannel(key, 'email', event.target.checked)
                          }
                        />
                      </td>
                      <td className="px-2 py-3 text-center align-top">
                        <input
                          type="checkbox"
                          aria-label={`${label} — WebEx`}
                          {...channelBox(prefs[key].webex, channels.webex)}
                          onChange={(event) =>
                            setDeliveryChannel(key, 'webex', event.target.checked)
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ChannelHints channels={channels} />
            <GroupSave group="deployments" state={state} onSave={saveGroup} inset />
          </section>
        ) : (
          <section id="notify-deployments" className={`${cardClass()} scroll-mt-28`}>
            <h3 className="font-semibold">Deployments and pull requests</h3>
            <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
              Connect Bitbucket or GitHub under Connectors to be told when a deployment of yours
              finishes or fails, or something happens on a pull request a chat is watching.
            </p>
          </section>
        )}

        <section id="notify-sharing" className={`${cardClass('none')} scroll-mt-28`}>
          <div className="p-4 pb-3">
            <h3 className="font-semibold">Sharing</h3>
            <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
              When someone gives you access to a chat or a bot of theirs.
            </p>
          </div>
          <div className="overflow-x-auto border-t border-gray-200 dark:border-gray-800">
            <table className="w-full min-w-[420px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-xs font-medium text-gray-500 dark:border-gray-800 dark:text-gray-400">
                  <th className="px-4 py-2 font-medium">When…</th>
                  <th className="w-20 px-2 py-2 text-center font-medium">App</th>
                  <th className="w-20 px-2 py-2 text-center font-medium">Outlook</th>
                  <th className="w-20 px-2 py-2 text-center font-medium">WebEx</th>
                </tr>
              </thead>
              <tbody>
                {SHARE_EVENTS.map(([key, label, hint]) => (
                  <tr
                    key={key}
                    className="border-t border-gray-100 first:border-t-0 dark:border-gray-900"
                  >
                    <td className="px-4 py-3 align-top">
                      <span className="font-medium">{label}</span>
                      {hint ? (
                        <span className="block text-xs text-gray-500 dark:text-gray-400">
                          {hint}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        aria-label={`${label} — App`}
                        checked={prefs[key].app}
                        onChange={(event) => setDeliveryChannel(key, 'app', event.target.checked)}
                      />
                    </td>
                    <td className="px-2 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        aria-label={`${label} — Outlook`}
                        {...channelBox(prefs[key].email, channels.outlook)}
                        onChange={(event) => setDeliveryChannel(key, 'email', event.target.checked)}
                      />
                    </td>
                    <td className="px-2 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        aria-label={`${label} — WebEx`}
                        {...channelBox(prefs[key].webex, channels.webex)}
                        onChange={(event) => setDeliveryChannel(key, 'webex', event.target.checked)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ChannelHints channels={channels} />
          <GroupSave group="sharing" state={state} onSave={saveGroup} inset />
        </section>

        <section id="notify-approvals" className={`${cardClass('none')} scroll-mt-28`}>
          <div className="p-4 pb-3">
            <h3 className="font-semibold">Approvals &amp; questions</h3>
            <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
              A task pauses until you decide — the card in Renkei is always on. Choose whether it
              also pages you by Outlook or WebEx while it waits.
            </p>
          </div>
          <div className="overflow-x-auto border-t border-gray-200 dark:border-gray-800">
            <table className="w-full min-w-[420px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-xs font-medium text-gray-500 dark:border-gray-800 dark:text-gray-400">
                  <th className="px-4 py-2 font-medium">When…</th>
                  <th className="w-20 px-2 py-2 text-center font-medium">App</th>
                  <th className="w-20 px-2 py-2 text-center font-medium">Outlook</th>
                  <th className="w-20 px-2 py-2 text-center font-medium">WebEx</th>
                </tr>
              </thead>
              <tbody>
                {PAUSE_EVENTS.map(([event, label, hint]) => (
                  <tr
                    key={event}
                    className="border-t border-gray-100 first:border-t-0 dark:border-gray-900"
                  >
                    <td className="px-4 py-3 align-top">
                      <span className="font-medium">{label}</span>
                      <span className="block text-xs text-gray-500 dark:text-gray-400">{hint}</span>
                    </td>
                    <td className="px-2 py-3 text-center align-top">
                      <AlwaysPill />
                    </td>
                    <td className="px-2 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        aria-label={`${label} — Outlook`}
                        {...channelBox(prefs[event].email, channels.outlook)}
                        onChange={(ev) => setPauseChannel(event, 'email', ev.target.checked)}
                      />
                    </td>
                    <td className="px-2 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        aria-label={`${label} — WebEx`}
                        {...channelBox(prefs[event].webex, channels.webex)}
                        onChange={(ev) => setPauseChannel(event, 'webex', ev.target.checked)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ChannelHints channels={channels} />
          <GroupSave group="pauses" state={state} onSave={saveGroup} inset />
        </section>

        <section id="notify-overrides" className={`${cardClass()} scroll-mt-28`}>
          <h3 className="font-semibold">Bot overrides</h3>
          <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
            Everything above is your general preference. Pick one of your own bots to set its own
            delivery for any of these events — an event you don&rsquo;t override here just falls
            through to the general preference.
          </p>

          {agents.length === 0 ? (
            <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
              You don&rsquo;t have any bots of your own yet.
            </p>
          ) : (
            <>
              <div className="mt-3">
                <label className="flex items-center gap-2 text-sm">
                  <span className="shrink-0 text-gray-500 dark:text-gray-400">Bot:</span>
                  <select
                    value={overrideAgentId}
                    onChange={(event) =>
                      dispatch({ type: 'overrideAgentPicked', agentId: event.target.value })
                    }
                    className={`${fieldClass('sm', true)} min-w-0 max-w-xs flex-1`}
                  >
                    {agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {overrideAgentId ? (
                <div className="mt-3 overflow-x-auto border-t border-gray-200 dark:border-gray-800">
                  <table className="w-full min-w-[520px] border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-gray-200 text-left text-xs font-medium text-gray-500 dark:border-gray-800 dark:text-gray-400">
                        <th className="px-4 py-2 font-medium">When…</th>
                        <th className="w-24 px-2 py-2 text-center font-medium">Override</th>
                        <th className="w-16 px-2 py-2 text-center font-medium">App</th>
                        <th className="w-20 px-2 py-2 text-center font-medium">Outlook</th>
                        <th className="w-20 px-2 py-2 text-center font-medium">WebEx</th>
                      </tr>
                    </thead>
                    <tbody>
                      {RUN_EVENTS.map(([key, label]) => {
                        const override = deliveryOverrideOf(overrideAgentId, key);
                        const effective = override ?? prefs[key];
                        return (
                          <tr
                            key={key}
                            className="border-t border-gray-100 first:border-t-0 dark:border-gray-900"
                          >
                            <td className="px-4 py-3 align-top">
                              <span className="font-medium">{label}</span>
                            </td>
                            <td className="px-2 py-3 text-center align-top">
                              <input
                                type="checkbox"
                                aria-label={`Override “${label}” for this bot`}
                                checked={!!override}
                                onChange={(event) =>
                                  toggleDeliveryOverride(overrideAgentId, key, event.target.checked)
                                }
                              />
                            </td>
                            <td className="px-2 py-3 text-center align-top">
                              <input
                                type="checkbox"
                                aria-label={`${label} — App (override)`}
                                checked={effective.app}
                                disabled={!override}
                                onChange={(event) =>
                                  setOverrideChannel(
                                    overrideAgentId,
                                    key,
                                    'app',
                                    event.target.checked
                                  )
                                }
                              />
                            </td>
                            <td className="px-2 py-3 text-center align-top">
                              <input
                                type="checkbox"
                                aria-label={`${label} — Outlook (override)`}
                                checked={channels.outlook && effective.email}
                                disabled={!override || !channels.outlook}
                                onChange={(event) =>
                                  setOverrideChannel(
                                    overrideAgentId,
                                    key,
                                    'email',
                                    event.target.checked
                                  )
                                }
                              />
                            </td>
                            <td className="px-2 py-3 text-center align-top">
                              <input
                                type="checkbox"
                                aria-label={`${label} — WebEx (override)`}
                                checked={channels.webex && effective.webex}
                                disabled={!override || !channels.webex}
                                onChange={(event) =>
                                  setOverrideChannel(
                                    overrideAgentId,
                                    key,
                                    'webex',
                                    event.target.checked
                                  )
                                }
                              />
                            </td>
                          </tr>
                        );
                      })}
                      {PAUSE_EVENTS.map(([key, label]) => {
                        const override = pauseOverrideOf(overrideAgentId, key);
                        const effective = override ?? prefs[key];
                        return (
                          <tr key={key} className="border-t border-gray-100 dark:border-gray-900">
                            <td className="px-4 py-3 align-top">
                              <span className="font-medium">{label}</span>
                            </td>
                            <td className="px-2 py-3 text-center align-top">
                              <input
                                type="checkbox"
                                aria-label={`Override “${label}” for this bot`}
                                checked={!!override}
                                onChange={(event) =>
                                  togglePauseOverride(overrideAgentId, key, event.target.checked)
                                }
                              />
                            </td>
                            <td className="px-2 py-3 text-center align-top">
                              <AlwaysPill />
                            </td>
                            <td className="px-2 py-3 text-center align-top">
                              <input
                                type="checkbox"
                                aria-label={`${label} — Outlook (override)`}
                                checked={channels.outlook && effective.email}
                                disabled={!override || !channels.outlook}
                                onChange={(event) =>
                                  setOverridePauseChannel(
                                    overrideAgentId,
                                    key,
                                    'email',
                                    event.target.checked
                                  )
                                }
                              />
                            </td>
                            <td className="px-2 py-3 text-center align-top">
                              <input
                                type="checkbox"
                                aria-label={`${label} — WebEx (override)`}
                                checked={channels.webex && effective.webex}
                                disabled={!override || !channels.webex}
                                onChange={(event) =>
                                  setOverridePauseChannel(
                                    overrideAgentId,
                                    key,
                                    'webex',
                                    event.target.checked
                                  )
                                }
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
              <ChannelHints channels={channels} />
            </>
          )}
          <GroupSave group="overrides" state={state} onSave={saveGroup} />
        </section>

        <section id="notify-acts" className={`${cardClass()} scroll-mt-28`}>
          <h3 className="font-semibold">Things your bots do</h3>
          <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
            Only actions that change something are ever offered here — reading is never announced.
            Open a connector to choose which of its kinds of actions you hear about, and where.
          </p>

          <div className="mt-3 space-y-1.5">
            {connectors.map((row) => {
              const summary = connectorSummary(prefs, row);
              return (
                <details
                  key={row.key}
                  className="rounded-lg border border-gray-200 dark:border-gray-800"
                >
                  <summary className="flex cursor-pointer list-none items-center gap-2 p-3 text-sm">
                    <ConnectorIcon capabilityKey={row.key} label={row.label} size={16} />
                    <span className="min-w-0 flex-1 truncate font-medium">{row.label}</span>
                    <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">
                      {summary.appOn} of {summary.total} in-app
                      {summary.anyExtraChannel ? ', plus Outlook/WebEx' : ''}
                    </span>
                    <span aria-hidden="true" className="shrink-0 text-gray-400">
                      ▾
                    </span>
                  </summary>

                  <div className="border-t border-gray-200 dark:border-gray-800">
                    <div className="flex items-center gap-3 px-3 pt-3 text-xs">
                      <span className="text-gray-500 dark:text-gray-400">App:</span>
                      <button
                        type="button"
                        onClick={() => setWholeConnector(row, 'app', true)}
                        className="text-blue-600 hover:underline dark:text-blue-400"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => setWholeConnector(row, 'app', false)}
                        className="text-gray-500 hover:underline"
                      >
                        Select none
                      </button>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[420px] border-collapse text-sm">
                        <thead>
                          <tr className="text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                            <th className="px-3 py-2 font-medium">
                              Also page me when {row.label}…
                            </th>
                            <th className="w-20 px-2 py-2 text-center font-medium">App</th>
                            <th className="w-20 px-2 py-2 text-center font-medium">Outlook</th>
                            <th className="w-20 px-2 py-2 text-center font-medium">WebEx</th>
                          </tr>
                        </thead>
                        <tbody>
                          {row.categories.map((category) => {
                            const delivery = deliveryForCategory(prefs, row.key, category);
                            return (
                              <tr
                                key={category}
                                className="border-t border-gray-100 dark:border-gray-900"
                              >
                                <td className="px-3 py-2 align-top">
                                  <span>{categoryLabel(category).label}</span>
                                  {categoryLabel(category).hint ? (
                                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                                      {categoryLabel(category).hint}
                                    </span>
                                  ) : null}
                                </td>
                                <td className="px-2 py-2 text-center align-top">
                                  <input
                                    type="checkbox"
                                    aria-label={`${row.label} ${categoryLabel(category).label} — App`}
                                    checked={delivery.app}
                                    onChange={(ev) =>
                                      setCategoryChannel(
                                        row.key,
                                        category,
                                        'app',
                                        ev.target.checked
                                      )
                                    }
                                  />
                                </td>
                                <td className="px-2 py-2 text-center align-top">
                                  <input
                                    type="checkbox"
                                    aria-label={`${row.label} ${categoryLabel(category).label} — Outlook`}
                                    {...channelBox(delivery.email, channels.outlook)}
                                    onChange={(ev) =>
                                      setCategoryChannel(
                                        row.key,
                                        category,
                                        'email',
                                        ev.target.checked
                                      )
                                    }
                                  />
                                </td>
                                <td className="px-2 py-2 text-center align-top">
                                  <input
                                    type="checkbox"
                                    aria-label={`${row.label} ${categoryLabel(category).label} — WebEx`}
                                    {...channelBox(delivery.webex, channels.webex)}
                                    onChange={(ev) =>
                                      setCategoryChannel(
                                        row.key,
                                        category,
                                        'webex',
                                        ev.target.checked
                                      )
                                    }
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </details>
              );
            })}
          </div>

          <ChannelHints channels={channels} />
          <GroupSave group="acts" state={state} onSave={saveGroup} />
        </section>

        <section id="notify-popups" className={`${cardClass()} scroll-mt-28`}>
          <h3 className="font-semibold">Pop-ups</h3>
          <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
            The cards that appear in a corner while you are using Renkei. Turning them off does not
            affect the notifications page.
          </p>
          {/* Two small controls: side by side once there is room. The corner
              choice means nothing with pop-ups off, so it stays disabled
              rather than being hidden — a control that vanishes reads as a
              bug, where a greyed one explains itself. */}
          <div className="@container mt-3">
            <div className="grid grid-cols-1 gap-x-6 gap-y-3 @xl:grid-cols-2">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="shrink-0"
                  checked={prefs.toastsEnabled}
                  onChange={(event) =>
                    dispatch({ type: 'toastsEnabled', on: event.target.checked })
                  }
                />
                Show pop-ups
              </label>
              <fieldset disabled={!prefs.toastsEnabled} className="min-w-0">
                <legend className="text-sm font-medium">Corner</legend>
                <div className="mt-1 flex flex-wrap gap-4">
                  {TOAST_CORNERS.map((corner) => (
                    <label key={corner} className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name="toastCorner"
                        className="shrink-0"
                        checked={prefs.toastCorner === corner}
                        onChange={() => dispatch({ type: 'toastCorner', corner })}
                      />
                      {corner === 'bottom-left' ? 'Bottom left' : 'Bottom right'}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          </div>
          <GroupSave group="popups" state={state} onSave={saveGroup} />
        </section>

        <section id="notify-browser" className={`${cardClass()} scroll-mt-28`}>
          <h3 className="font-semibold">Browser notifications</h3>
          <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
            The other half of pop-ups: your system&rsquo;s own notifications, shown when Renkei is
            open in a background tab. Nothing fires while you are looking at Renkei — that is what
            the pop-ups are for. Remembered by this browser only, not your account — sign in
            somewhere else and it starts off there too.
          </p>
          <div className="mt-3 flex flex-wrap items-start gap-x-3 gap-y-2">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 shrink-0"
                checked={desktopEnabled}
                disabled={desktop.switchDisabled}
                onChange={(event) => void toggleDesktop(event.target.checked)}
              />
              <span className="min-w-0">
                Show system notifications
                <span className="block text-xs text-gray-500 dark:text-gray-400">
                  Your browser asks its own permission the first time — both switches have to be on.
                </span>
              </span>
            </label>
            {/*
              The switch already reads on, but the browser's own answer has
              drifted back to "ask" — a site-settings reset is the usual
              cause. Unchecking and rechecking the box would not fix this
              (it would just turn the preference off), so this is a
              separate control that re-asks without touching it.
            */}
            {desktop.showAllow ? (
              <button
                type="button"
                onClick={() => void retryPermission()}
                className={`${buttonClass('primary', 'sm')} shrink-0`}
              >
                Allow notifications
              </button>
            ) : null}
            {/*
              The states worth a sentence, not every state: 'granted' needs
              nothing beyond the hint above, and null (one server-rendered
              frame) must claim nothing it cannot know yet.
            */}
            {permission === 'unsupported' ? (
              <p className="w-full text-xs text-gray-500 dark:text-gray-400">
                This browser can&rsquo;t show them. On iPhone and iPad they only work once Renkei is
                added to the Home Screen.
              </p>
            ) : null}
            {permission === 'denied' ? (
              <p className="w-full text-xs text-amber-700 dark:text-amber-400">
                Blocked for this site in your browser&rsquo;s settings, which is why nothing shows
                up even with this switch on: once a browser has recorded &ldquo;block&rdquo;, it
                won&rsquo;t ask again on its own, so Renkei can&rsquo;t re-prompt for you. Open this
                page&rsquo;s site settings (usually behind the padlock or the icon left of the
                address bar), allow notifications, then reload.
              </p>
            ) : null}
            {subscribeError ? (
              <p className="w-full text-xs text-amber-700 dark:text-amber-400">
                Your browser allowed it, but telling Renkei&rsquo;s server about this device
                didn&rsquo;t work — a connection hiccup, most likely. Try the switch again in a
                moment.
              </p>
            ) : null}
            <label className="flex w-full items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 shrink-0"
                checked={prefs.chatReplyDesktop}
                disabled={desktop.chatReplyDisabled}
                onChange={(event) =>
                  dispatch({ type: 'chatReplyDesktop', on: event.target.checked })
                }
              />
              <span className="min-w-0">
                Also notify me when a bot replies in a chat while I&rsquo;m away
                <span className="block text-xs text-gray-500 dark:text-gray-400">
                  Off by default, and needs the switch above on too — nothing while a Renkei tab is
                  the one in front.
                </span>
              </span>
            </label>
            {/*
              Where a click on the banner lands. Part of the synced
              preferences rather than this browser's flag: it is a choice
              about the notification, not about the device, and the server
              reads it when it sends the push and again when the click
              comes back. Not gated on the switch above — it also decides
              what a click does on a banner some OTHER device shows.
            */}
            <label className="flex w-full items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 shrink-0"
                checked={prefs.openInSourceApp}
                onChange={(event) =>
                  dispatch({ type: 'openInSourceApp', on: event.target.checked })
                }
              />
              <span className="min-w-0">
                Open the notification&rsquo;s own application when I click a system notification
                <span className="block text-xs text-gray-500 dark:text-gray-400">
                  A notification about a Jira issue opens the issue in Jira, a WebEx message opens
                  WebEx. Off, the click brings you to your notifications in Renkei instead, with the
                  link one tap away. Either way the notification is marked read, and anything that
                  lives in Renkei — a chat waiting on you — opens in Renkei.
                </span>
              </span>
            </label>
          </div>
          <GroupSave group="browser" state={state} onSave={saveGroup} />
        </section>
        {isOperator ? (
          <section
            id="notify-reports"
            className={`${cardClass()} scroll-mt-28`}
            data-testid="prefs-reports"
          >
            <h3 className="font-semibold">Reports and ratings</h3>
            <div className="mt-3 space-y-2">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 shrink-0"
                  checked={prefs.reportIssues}
                  onChange={(event) => dispatch({ type: 'reportIssues', on: event.target.checked })}
                />
                <span className="min-w-0">Someone reports a problem</span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 shrink-0"
                  checked={prefs.reportRatings}
                  onChange={(event) =>
                    dispatch({ type: 'reportRatings', on: event.target.checked })
                  }
                />
                <span className="min-w-0">
                  Chat replies are rated
                  <span className="block text-xs text-gray-500 dark:text-gray-400">
                    One count an hour at most.
                  </span>
                </span>
              </label>
            </div>
            <GroupSave group="reports" state={state} onSave={saveGroup} />
          </section>
        ) : null}
      </section>
    </div>
  );
}
