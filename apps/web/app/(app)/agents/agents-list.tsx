'use client';

/**
 * The team: one card per bot, two across (one on a phone). A card reads
 * like a teammate — a face, a name, a status word, the bot's job (the
 * GENERATED description, the save-time summary that is the owner's
 * spot-check), what it watches in one quiet line — and has one button,
 * Message, which opens a chat with the bot. What else a person does to a
 * bot from here is behind the card's "more" menu: start a task now, edit,
 * turn on or off, delete.
 *
 * What a card says and offers, and what a press does, is
 * agents-list.model.ts; this makes the calls and draws.
 */

import React, { useCallback, useEffect, useReducer, useRef } from 'react';
import Link from 'next/link';
import { useRefresh } from '@/lib/use-refresh';
import type { StoredAgent } from '@/lib/agents/store';
import { sendJsonFull } from '@/lib/fetch-json';
import { invokeAgentRun } from '@/lib/agents/invoke-client';
import { savePayloadOf } from '@/lib/agents/save-payload';
import { triggerSummary } from '@/lib/agents/trigger-summary';
import { Icon, ICONS } from '@/components/icons';
import BotFace from '@/components/bot-face';
import LocalTime from '@/components/local-time';
import Modal from '@/components/modal';
import ConfirmRunModal from './confirm-run-modal';
import AccessCountBadge from './access-count-badge';
import {
  Button,
  MenuItem,
  Notice,
  buttonClass,
  cardClass,
  iconButtonClass,
  menuClass,
  menuItemClass,
  useMenu,
} from '@renkei/ui';
import {
  MESSAGE_OFF_ASKER_REASON,
  MESSAGE_OFF_REASON,
  cardStatus,
  init,
  isBusy,
  menuEntries,
  messageHref,
  reducer,
  startedFor,
  statusWord,
  watchesLine,
  type CardLive,
  type CardStatus,
  type MenuAction,
  type MenuEntry,
} from './agents-list.model';

/** A card in the "Shared with you" group: whose it is, and until when. */
export interface SharedAgentCard {
  agent: StoredAgent;
  sharedBy: string;
  /** It is the organization's own, open to the viewer, rather than a colleague's share. */
  organization?: boolean;
  /** The viewer can ask it and no more (agents-list.model.ts). */
  askOnly: boolean;
  expiresAt: string | null;
}

/**
 * The dot beside the status word, in the colours the app's badges give the
 * same meanings: amber to look at, blue in hand, green good. Off is a
 * hollow ring: nothing is on.
 */
const STATUS_DOT: Record<CardStatus, string> = {
  off: 'border border-gray-400 dark:border-gray-500',
  waiting: 'bg-amber-500',
  working: 'bg-blue-500',
  free: 'bg-green-500',
};

const MENU_ICON: Record<MenuAction, string> = {
  start: ICONS.play,
  edit: ICONS.pencil,
  toggle: ICONS.moon,
  delete: ICONS.trash,
};

/** The card's "more" button and the menu under it. */
function CardMenu({
  agent,
  entries,
  open,
  disabled,
  onToggle,
  onClose,
  onAction,
}: {
  agent: StoredAgent;
  entries: MenuEntry[];
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onClose: () => void;
  onAction: (action: MenuAction) => void;
}) {
  const root = useRef<HTMLDivElement | null>(null);
  useMenu(open, root, onClose);
  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More for ${agent.name}`}
        title="More"
        disabled={disabled}
        onClick={onToggle}
        className={iconButtonClass()}
      >
        <Icon path={ICONS.more} />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label={`More for ${agent.name}`}
          className={`${menuClass()} absolute right-0 top-full z-20 mt-1 flex w-max flex-col p-1 text-sm`}
        >
          {entries.map((entry) =>
            // Edit goes somewhere, so it is a link: it can be opened in a new tab.
            entry.action === 'edit' ? (
              <Link
                key={entry.action}
                role="menuitem"
                href={`/agents/${agent.id}/edit`}
                className={`${menuItemClass()} flex w-full items-center gap-2 whitespace-nowrap`}
              >
                <Icon path={MENU_ICON.edit} className="h-4 w-4 text-gray-400" />
                {entry.label}
              </Link>
            ) : (
              <MenuItem
                key={entry.action}
                onClick={() => onAction(entry.action)}
                className={`whitespace-nowrap ${
                  entry.action === 'delete' ? 'text-red-600 dark:text-red-400' : ''
                }`}
              >
                <Icon
                  path={MENU_ICON[entry.action]}
                  className={`h-4 w-4 ${entry.action === 'delete' ? '' : 'text-gray-400'}`}
                />
                {entry.label}
              </MenuItem>
            )
          )}
        </div>
      ) : null}
    </div>
  );
}

/** The bot's job: its generated summary, or where that stands. */
function Job({ agent }: { agent: StoredAgent }) {
  if (agent.descriptionStatus === 'stale') {
    return (
      <span className="flex items-center gap-2 italic text-gray-400 dark:text-gray-500">
        <span
          aria-hidden="true"
          className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-gray-300 border-t-blue-600 dark:border-gray-700 dark:border-t-blue-400"
        />
        Writing a summary…
      </span>
    );
  }
  if (agent.description) return <span title={agent.description}>{agent.description}</span>;
  return (
    <span className="italic text-gray-400 dark:text-gray-500">
      No summary of its job yet. One is written when it is saved.
    </span>
  );
}

export function AgentsList({
  agents,
  shared = [],
  live = {},
}: {
  agents: StoredAgent[];
  /** Someone else's bots this viewer holds access grants on. */
  shared?: SharedAgentCard[];
  /** What each bot has live right now, by id; a bot not in it has nothing. */
  live?: Record<string, CardLive>;
}) {
  const { refresh, pending } = useRefresh();
  const [state, dispatch] = useReducer(reducer, undefined, init);
  const closeMenu = useCallback(() => dispatch({ type: 'menuClosed' }), []);

  // Summaries are written after the save response; while any card is still
  // waiting on one, refresh the server-rendered list a few times so the
  // spinner resolves without a manual reload. Bounded — a generation that
  // died mid-flight must not turn this page into a refresh loop.
  const staleRefreshes = useRef(0);
  const anyStale = agents.some((agent) => agent.descriptionStatus === 'stale');
  useEffect(() => {
    if (!anyStale || staleRefreshes.current >= 20) return;
    const timer = setTimeout(() => {
      staleRefreshes.current += 1;
      refresh();
    }, 3_000);
    return () => clearTimeout(timer);
  }, [anyStale, agents, refresh]);

  const startTask = async (agent: { id: string; name: string }, confirm = false) => {
    dispatch({ type: 'startSent', agentId: agent.id });
    const answer = await invokeAgentRun(agent.id, confirm);
    dispatch({ type: 'startAnswered', agentId: agent.id, name: agent.name, answer });
    // The new task shows in "Working now" and on the card's status.
    if (answer.kind === 'started') refresh();
  };

  // The save replaces the whole bot, so the switch sends it back as it
  // stands with only on/off changed.
  const toggle = async (agent: StoredAgent) => {
    dispatch({ type: 'toggleSent', agentId: agent.id });
    const result = await sendJsonFull(
      `/api/agents/${agent.id}`,
      'PUT',
      savePayloadOf(agent, { enabled: !agent.enabled })
    );
    dispatch({ type: 'toggleAnswered', error: result.error });
    if (!result.error) refresh();
  };

  const remove = async (agentId: string) => {
    dispatch({ type: 'deleteSent', agentId });
    const result = await sendJsonFull(`/api/agents/${agentId}`, 'DELETE');
    dispatch({ type: 'deleteAnswered', error: result.error });
    if (!result.error) refresh();
  };

  const act = (agent: StoredAgent, action: MenuAction) => {
    if (action === 'start') void startTask(agent);
    else if (action === 'toggle') void toggle(agent);
    else if (action === 'delete') {
      dispatch({ type: 'deleteAsked', agentId: agent.id, name: agent.name });
    }
  };

  if (agents.length === 0 && shared.length === 0) {
    return (
      <div className={`${cardClass('lg')} text-center`}>
        <h2 className="text-base font-semibold">You have no bots yet</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-gray-600 dark:text-gray-400">
          A bot is a helper with one job. You say in plain words what it should do, and then you
          message it like a colleague, or let it watch your inbox, your meetings or a schedule and
          pick up tasks on its own. It works with your own connections and asks before it does
          anything you have not allowed.
        </p>
        <Link href="/agents/new" className={`${buttonClass('primary', 'lg')} mt-4 inline-block`}>
          Make your first bot
        </Link>
      </div>
    );
  }

  const renderCard = (agent: StoredAgent, sharedInfo?: SharedAgentCard) => {
    const askOnly = sharedInfo?.askOnly === true;
    const status = cardStatus(agent.enabled, live[agent.id]);
    const busy = isBusy(state, agent.id) || pending;
    const started = startedFor(state, agent.id);
    const watches = watchesLine(
      agent.triggers.map((trigger) => ({
        summary: triggerSummary(trigger.draft),
        enabled: trigger.enabled,
      }))
    );
    const entries = menuEntries({
      enabled: agent.enabled,
      shared: sharedInfo !== undefined,
      askOnly,
      watchKinds: agent.triggers.map((trigger) => trigger.draft.kind),
    });
    const messageClass = `${buttonClass('primary')} inline-flex w-full items-center justify-center gap-2`;
    return (
      <li key={agent.id} className={`${cardClass()} flex min-w-0 flex-col`}>
        <div className="flex items-start gap-3">
          <BotFace id={agent.id} name={agent.name} size="lg" />
          <div className="min-w-0 flex-1">
            {askOnly ? (
              <p title={agent.name} className="truncate text-sm font-semibold">
                {agent.name}
              </p>
            ) : (
              <Link
                href={`/agents/${agent.id}`}
                title={agent.name}
                className="block truncate text-sm font-semibold hover:underline"
              >
                {agent.name}
              </Link>
            )}
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
              {askOnly && agent.enabled ? (
                'You can ask it'
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${STATUS_DOT[status]}`}
                  />
                  {statusWord(status)}
                </span>
              )}
              {sharedInfo ? null : <AccessCountBadge agentId={agent.id} />}
            </p>
          </div>
          {entries.length === 0 ? null : (
            <CardMenu
              agent={agent}
              entries={entries}
              open={state.menuFor === agent.id}
              disabled={busy}
              onToggle={() => dispatch({ type: 'menuToggled', agentId: agent.id })}
              onClose={closeMenu}
              onAction={(action) => act(agent, action)}
            />
          )}
        </div>

        {sharedInfo ? (
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {sharedInfo.organization
              ? 'The organization’s bot'
              : `Shared by ${sharedInfo.sharedBy}`}
            {sharedInfo.expiresAt ? (
              <>
                {' '}
                until <LocalTime at={sharedInfo.expiresAt} format="date" />
              </>
            ) : null}
          </p>
        ) : null}

        <p className="mt-3 line-clamp-3 break-words text-sm text-gray-700 dark:text-gray-300">
          <Job agent={agent} />
        </p>

        {askOnly ? null : (
          <p title={watches} className="mt-2 truncate text-xs text-gray-500 dark:text-gray-400">
            {watches}
          </p>
        )}

        {started ? (
          <p role="status" className="mt-2 text-xs text-blue-700 dark:text-blue-400">
            {started.href ? (
              <Link href={started.href} className="hover:underline">
                Task started — open it
              </Link>
            ) : (
              'Task started'
            )}
          </p>
        ) : null}

        <div className="mt-auto pt-3">
          {agent.enabled ? (
            <Link href={messageHref(agent.id)} className={messageClass}>
              <Icon path={ICONS.chat} className="h-4 w-4" />
              Message
            </Link>
          ) : (
            // Off: the button keeps its place, greyed, and says why.
            <span
              role="link"
              aria-disabled="true"
              title={askOnly ? MESSAGE_OFF_ASKER_REASON : MESSAGE_OFF_REASON}
              className={`${messageClass} cursor-not-allowed opacity-50`}
            >
              <Icon path={ICONS.chat} className="h-4 w-4" />
              Message
            </span>
          )}
        </div>
      </li>
    );
  };

  const grid = 'grid grid-cols-1 gap-3 sm:grid-cols-2';
  return (
    <div className="space-y-3">
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      {agents.length > 0 ? (
        <ul aria-label="Your bots" className={grid}>
          {agents.map((agent) => renderCard(agent))}
        </ul>
      ) : null}
      {shared.length > 0 ? (
        <div className="pt-3">
          <h2
            id="agents-shared-heading"
            className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400"
          >
            Shared with you
          </h2>
          <ul aria-labelledby="agents-shared-heading" className={grid}>
            {shared.map((entry) => renderCard(entry.agent, entry))}
          </ul>
        </div>
      ) : null}
      {state.confirmStart ? (
        <ConfirmRunModal
          agentName={state.confirmStart.name}
          message={state.confirmStart.message}
          busy={state.busy === state.confirmStart.agentId}
          onCancel={() => dispatch({ type: 'confirmStartCancelled' })}
          onConfirm={() =>
            state.confirmStart &&
            void startTask({ id: state.confirmStart.agentId, name: state.confirmStart.name }, true)
          }
        />
      ) : null}
      {state.deleting ? (
        <Modal
          title={`Delete “${state.deleting.name}”?`}
          size="sm"
          dismissible={state.busy === null}
          onClose={() => dispatch({ type: 'deleteCancelled' })}
        >
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Its task history is deleted with it. This cannot be undone.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={state.busy !== null}
              onClick={() => dispatch({ type: 'deleteCancelled' })}
            >
              Cancel
            </Button>
            <Button
              variant="dangerSolid"
              disabled={state.busy !== null}
              onClick={() => state.deleting && void remove(state.deleting.agentId)}
            >
              {state.busy !== null ? 'Deleting…' : 'Delete bot'}
            </Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
