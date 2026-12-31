'use client';

/**
 * A bot's Watches tab: a card for each place a watch can come from, and
 * the card opened as a dialog to say what to watch there and how to
 * narrow it.
 *
 * A card shows the connector and whether the bot is watching it; pressing
 * it opens the dialog. In the dialog a connector lists the things that can
 * be watched, each with a switch and, once on, its criteria; the clock
 * lists its schedules; another bot lists the bots it follows; another
 * system lists the ways in it has. Save in the dialog sends the bot with
 * its watches replaced (PUT /api/agents/{id}); nothing is saved before.
 *
 * This file makes the call and draws. Which cards there are, what a
 * switch does, when Save can be pressed, the request and what a refused
 * save leaves on screen are watches.model.ts.
 */

import { useEffect, useReducer } from 'react';
import Link from 'next/link';
import { VARIABLE_NAME_PATTERN, type TriggerDraft } from '@renkei/agents';
import { isRecord, isString } from '@renkei/guards';
import { Notice, Select, Switch, badgeClass, buttonClass, cardClass, insetClass } from '@renkei/ui';
import BotFace from '@/components/bot-face';
import ChipListInput from '@/components/chip-list-input';
import ConnectorIcon from '@/components/connector-icon';
import { Icon, ICONS } from '@/components/icons';
import Modal from '@/components/modal';
import RemoveButton from '@/components/remove-button';
import { ScheduleEditor, type CalendarOption } from '@/components/schedule-picker';
import TriggerFilterPanel from '@/components/trigger-filter-panel';
import { saveRefusal } from '@/lib/agents/save-refusal';
import type { StoredAgent } from '@/lib/agents/store';
import { sendJsonFull } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import {
  botsToFollow,
  canSave,
  cardLine,
  errorLine,
  init,
  openWatches,
  reducer,
  requestBody,
  systemCard,
  watchCards,
  watchLine,
  watchableEvents,
  type MintedKey,
  type OtherBot,
  type Watch,
  type WatchCard,
  type WatchCatalogEntry,
  type WatchSource,
  type WatchesAction,
} from './watches.model';

/** The zone a new schedule starts in: the browser's own. */
function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

/** The keys a save made, out of its answer. */
function keysOf(answer: unknown): MintedKey[] {
  if (!isRecord(answer) || !Array.isArray(answer.apiKeys)) return [];
  return answer.apiKeys.flatMap((entry) =>
    isRecord(entry) && isString(entry.triggerId) && isString(entry.key)
      ? [{ triggerId: entry.triggerId, key: entry.key }]
      : []
  );
}

/** The mark on a card: the connector's own, or one of ours for the three that have none. */
function CardMark({ card }: { card: WatchCard }) {
  if (card.connector) {
    return <ConnectorIcon capabilityKey={card.connector} label={card.title} size={28} />;
  }
  const path =
    card.source.kind === 'clock'
      ? ICONS.clock
      : card.source.kind === 'bot'
        ? ICONS.agent
        : ICONS.code;
  return (
    <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300">
      <Icon path={path} />
    </span>
  );
}

export default function WatchesPanel({
  agent,
  others,
  connectors,
  catalog,
  calendars,
  organization,
  canEdit,
}: {
  agent: StoredAgent;
  /** The owner's other bots. */
  others: OtherBot[];
  /** The connectors the owner can use now. */
  connectors: string[];
  catalog: WatchCatalogEntry[];
  calendars: CalendarOption[];
  organization: boolean;
  canEdit: boolean;
}): React.ReactNode {
  const [state, dispatch] = useReducer(reducer, agent.triggers, init);
  const { refresh, pending } = useRefresh();
  // The page reads the bot again after a save: its watches come back with their ids.
  useEffect(() => {
    dispatch({ type: 'reloaded', triggers: agent.triggers });
  }, [agent.triggers]);

  const context = { connectors, others, organization, catalog };
  const cards = watchCards(state, context);
  const system = systemCard(state, context);
  const open = state.open;
  const busy = state.saving || pending;
  const error = errorLine(state);

  const save = async () => {
    const started = reducer(state, { type: 'saveStarted' });
    if (started === state) return;
    dispatch({ type: 'saveStarted' });
    const result = await sendJsonFull(`/api/agents/${agent.id}`, 'PUT', requestBody(agent, state));
    if (result.error) {
      dispatch({
        type: 'saveFailed',
        message: saveRefusal(result.data, 'Its watches could not be saved.'),
      });
      return;
    }
    dispatch({ type: 'saved', keys: keysOf(result.data) });
    refresh();
  };

  const openCard = (source: WatchSource) => {
    if (canEdit) dispatch({ type: 'opened', source });
  };
  const add = (draft: TriggerDraft) => dispatch({ type: 'added', key: crypto.randomUUID(), draft });
  const send = (action: WatchesAction) => dispatch(action);

  const openTitle = open
    ? open.source.kind === 'system'
      ? system.title
      : (cards.find((card) => JSON.stringify(card.source) === JSON.stringify(open.source))?.title ??
        'Watch')
    : '';

  return (
    <>
      <p className="text-sm text-gray-600 dark:text-gray-400">
        What starts it working without anyone asking.
        {canEdit ? ' Press a card to choose what it watches there.' : ''}
      </p>

      <ul aria-label="What it can watch" className="grid gap-3 sm:grid-cols-2">
        {cards.map((card) => (
          <li key={card.id}>
            <button
              type="button"
              disabled={!canEdit || busy}
              onClick={() => openCard(card.source)}
              className={`${cardClass()} flex h-full w-full items-start gap-3 text-left enabled:hover:border-blue-500 disabled:cursor-default`}
            >
              <CardMark card={card} />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{card.title}</span>
                  <span className={badgeClass(card.watching ? 'green' : 'neutral')}>
                    {card.watching ? 'Watching' : 'Not watching'}
                  </span>
                </span>
                {card.watching || card.off > 0 ? (
                  <span className="mt-1 block break-words text-sm text-gray-600 dark:text-gray-400">
                    {cardLine(card)}
                  </span>
                ) : null}
                {card.problem ? (
                  <span className="mt-1 block break-words text-xs text-red-600 dark:text-red-400">
                    Last problem: {card.problem}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        ))}
      </ul>

      {organization ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          The organization’s bot cannot watch a person’s mail or meetings: those belong to the
          person whose account they are in.
        </p>
      ) : canEdit ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Something missing?{' '}
          <Link
            href="/preferences/connectors"
            className="text-blue-600 hover:underline dark:text-blue-400"
          >
            Connect it
          </Link>{' '}
          and it shows up here.
        </p>
      ) : null}

      <p className="text-sm">
        {canEdit ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => openCard({ kind: 'system' })}
            className="font-medium text-blue-600 hover:underline dark:text-blue-400"
          >
            Advanced: let another system send it data
          </button>
        ) : null}
        {system.watching ? (
          <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">
            {system.lines.length === 1
              ? 'One way in is open.'
              : `${system.lines.length} ways in are open.`}
          </span>
        ) : null}
      </p>

      {open ? (
        <Modal
          title={openTitle}
          subtitle="Nothing changes until you save."
          size="lg"
          onClose={() => dispatch({ type: 'closed' })}
        >
          <div className="space-y-4">
            {open.source.kind === 'connector'
              ? watchableEvents(state).map((event) => (
                  <section key={event.eventId} className={`${insetClass()} p-3`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold">{event.label}</h3>
                        <p className="text-xs text-gray-600 dark:text-gray-400">
                          {event.description}
                        </p>
                      </div>
                      <Switch
                        checked={event.on}
                        label={`Watch: ${event.label}`}
                        disabled={busy}
                        onChange={(on) =>
                          send({
                            type: 'eventSwitched',
                            eventId: event.eventId,
                            on,
                            key: crypto.randomUUID(),
                          })
                        }
                      />
                    </div>
                    {event.watches
                      .filter((watch) => watch.enabled)
                      .map((watch) =>
                        watch.draft.kind === 'event' ? (
                          <div key={watch.key} className="mt-3">
                            <TriggerFilterPanel
                              eventId={event.eventId}
                              match={watch.draft.match ?? {}}
                              onChange={(match) =>
                                send({
                                  type: 'changed',
                                  key: watch.key,
                                  draft: { kind: 'event', eventId: event.eventId, match },
                                })
                              }
                            />
                          </div>
                        ) : null
                      )}
                  </section>
                ))
              : null}

            {open.source.kind === 'clock' ? (
              <>
                {openWatches(state).length === 0 ? (
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    It has no schedule. Add one and it starts by the clock.
                  </p>
                ) : null}
                {openWatches(state).map((watch) =>
                  watch.draft.kind === 'schedule' ? (
                    <section key={watch.key} className={`${insetClass()} p-3`}>
                      <WatchHead watch={watch} others={others} busy={busy} send={send} />
                      <ScheduleEditor
                        value={watch.draft}
                        calendars={calendars}
                        onChange={(config) =>
                          send({
                            type: 'changed',
                            key: watch.key,
                            draft: { kind: 'schedule', ...config },
                          })
                        }
                      />
                    </section>
                  ) : null
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    add({
                      kind: 'schedule',
                      recurrences: [{ every: 'day', at: '09:00' }],
                      timezone: browserTimeZone(),
                    })
                  }
                  className={`${buttonClass('secondary', 'sm')} inline-flex items-center gap-1`}
                >
                  <Icon path={ICONS.plus} className="h-3.5 w-3.5" />
                  Add a schedule
                </button>
              </>
            ) : null}

            {open.source.kind === 'bot' ? (
              <>
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  It starts when one of these bots finishes a task, and is handed what that bot
                  produced.
                </p>
                {openWatches(state).map((watch) => (
                  <section key={watch.key} className={`${insetClass()} p-3`}>
                    <WatchHead watch={watch} others={others} busy={busy} send={send} />
                  </section>
                ))}
                {botsToFollow(state, others).length > 0 ? (
                  <Select
                    aria-label="Follow another bot"
                    value=""
                    disabled={busy}
                    onChange={(event) => {
                      if (event.target.value)
                        add({ kind: 'agent', callerAgentId: event.target.value });
                    }}
                  >
                    <option value="">Follow another bot…</option>
                    {botsToFollow(state, others).map((bot) => (
                      <option key={bot.id} value={bot.id}>
                        {bot.name}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {others.length === 0
                      ? 'There are no other bots for it to follow yet.'
                      : 'It already follows every other bot.'}
                  </p>
                )}
              </>
            ) : null}

            {open.source.kind === 'system' ? (
              <>
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  Another system starts it by sending a request with a key. The key is shown once,
                  when you save.
                </p>
                {openWatches(state).map((watch) =>
                  watch.draft.kind === 'api' ? (
                    <section key={watch.key} className={`${insetClass()} p-3`}>
                      <WatchHead watch={watch} others={others} busy={busy} send={send} />
                      {watch.keyHint ? (
                        <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">
                          Its key ends in …{watch.keyHint}.
                        </p>
                      ) : null}
                      <SentInputs
                        inputs={watch.draft.inputs}
                        onChange={(inputs) =>
                          send({ type: 'changed', key: watch.key, draft: { kind: 'api', inputs } })
                        }
                      />
                    </section>
                  ) : null
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => add({ kind: 'api', inputs: [] })}
                  className={`${buttonClass('secondary', 'sm')} inline-flex items-center gap-1`}
                >
                  <Icon path={ICONS.plus} className="h-3.5 w-3.5" />
                  Add a way in
                </button>
              </>
            ) : null}

            {error ? <Notice tone="error">{error}</Notice> : null}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => dispatch({ type: 'closed' })}
                className={buttonClass('secondary')}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canSave(state) || pending}
                onClick={() => void save()}
                className={buttonClass()}
              >
                {state.saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {state.keys.length > 0 ? (
        <Modal
          title="Copy the key now"
          subtitle="It is shown this once and cannot be read again."
          dismissible={false}
          onClose={() => dispatch({ type: 'keysTaken' })}
        >
          {state.keys.map((minted) => (
            <code
              key={minted.triggerId}
              className="mb-2 block select-all break-all rounded-sm bg-gray-50 px-2 py-1 text-xs dark:bg-gray-900"
            >
              {minted.key}
            </code>
          ))}
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={() => dispatch({ type: 'keysTaken' })}
              className={buttonClass()}
            >
              I have copied it
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

/** One schedule, followed bot or way in: what it is, its switch, and taking it off. */
function WatchHead({
  watch,
  others,
  busy,
  send,
}: {
  watch: Watch;
  others: OtherBot[];
  busy: boolean;
  send: (action: WatchesAction) => void;
}) {
  const line = watchLine(watch, others);
  const followed =
    watch.draft.kind === 'agent'
      ? others.find((bot) => watch.draft.kind === 'agent' && bot.id === watch.draft.callerAgentId)
      : undefined;
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
        {followed ? <BotFace id={followed.id} name={followed.name} size="sm" /> : null}
        <span className="break-words">{line}</span>
      </p>
      <div className="flex shrink-0 items-center gap-2">
        <Switch
          checked={watch.enabled}
          label={`Watch: ${line}`}
          disabled={busy}
          onChange={(on) => send({ type: 'switched', key: watch.key, on })}
        />
        <RemoveButton
          compact
          label="Remove"
          accessibleLabel={`Remove: ${line}`}
          disabled={busy}
          onClick={() => send({ type: 'removed', key: watch.key })}
        />
      </div>
    </div>
  );
}

/** The pieces of information another system sends, by name. */
function SentInputs({
  inputs,
  onChange,
}: {
  inputs: { name: string; label: string }[];
  onChange: (inputs: { name: string; label: string }[]) => void;
}) {
  return (
    <ChipListInput
      label="What the other system sends"
      hint="Name each piece of information; the bot's instructions can then use them."
      placeholder="e.g. ticket"
      values={inputs.map((input) => input.name)}
      onChange={(names) =>
        onChange(
          names.map((name) => inputs.find((entry) => entry.name === name) ?? { name, label: name })
        )
      }
      validate={(value) =>
        VARIABLE_NAME_PATTERN.test(value)
          ? null
          : 'Start with a letter, then letters, numbers, spaces, ".", "-" or "_".'
      }
      emptyMeans="Nothing named: the other system sends only the request itself."
    />
  );
}
