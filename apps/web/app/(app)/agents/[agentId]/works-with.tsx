'use client';

/**
 * "Bots it works with" on a bot's Team tab: the owner's other bots this one may
 * hand part of a task to, as chips with their faces. The owner adds one
 * from a short list of their other bots and takes one off with its ×; each
 * change saves at once through the bot's ordinary save
 * (PUT /api/agents/{id}), which replaces the whole bot, so the request is
 * the bot as it stands with its teammates changed. A colleague the bot is
 * shared with reads the list and changes nothing.
 *
 * What the chips and the list show, what is sent and what a refused save
 * leaves behind are works-with.model.ts.
 */

import { useCallback, useReducer, useRef } from 'react';
import BotFace from '@/components/bot-face';
import { Icon, ICONS } from '@/components/icons';
import type { StoredAgent } from '@/lib/agents/store';
import { sendJsonFull } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import { MenuItem, buttonClass, iconButtonClass, menuClass, useMenu } from '@renkei/ui';
import {
  canAdd,
  errorLine,
  init,
  offered,
  reducer,
  requestBody,
  teammatesOf,
  type OtherBot,
  type WorksWithAction,
} from './works-with.model';

export default function WorksWith({
  agent,
  others,
  canEdit,
}: {
  agent: StoredAgent;
  /** The owner's other bots: all of them for the owner, only the teammates for anyone else. */
  others: OtherBot[];
  canEdit: boolean;
}) {
  const [state, dispatch] = useReducer(reducer, agent.teammates, init);
  const { refresh, pending } = useRefresh();
  const root = useRef<HTMLDivElement | null>(null);
  const closePicker = useCallback(() => dispatch({ type: 'closePicker' }), []);
  useMenu(state.picking, root, closePicker);

  // A change the model takes is a save: send the bot with it, then say how it went.
  const change = async (action: WorksWithAction) => {
    const next = reducer(state, action);
    if (next === state) return;
    dispatch(action);
    const result = await sendJsonFull(
      `/api/agents/${agent.id}`,
      'PUT',
      requestBody(agent, next, others)
    );
    if (result.error) {
      dispatch({ type: 'failed', message: result.error });
      return;
    }
    dispatch({ type: 'saved' });
    refresh();
  };

  const teammates = teammatesOf(state, others);
  const choices = offered(state, others);
  const error = errorLine(state);
  const busy = state.saving || pending;

  return (
    <div>
      {teammates.length > 0 ? (
        <ul aria-label="Bots it works with" className="flex flex-wrap gap-2">
          {teammates.map((bot) => (
            <li
              key={bot.id}
              className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-sm font-medium"
            >
              <BotFace id={bot.id} name={bot.name} size="sm" />
              <span className="truncate">{bot.name}</span>
              {canEdit ? (
                <button
                  type="button"
                  aria-label={`Stop working with ${bot.name}`}
                  title={`Stop working with ${bot.name}`}
                  disabled={busy}
                  onClick={() => void change({ type: 'remove', id: bot.id })}
                  className={iconButtonClass('sm')}
                >
                  <Icon path={ICONS.close} className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-gray-500 dark:text-gray-400">Nobody yet. It works alone.</p>
      )}
      <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
        It can hand part of a task to these bots.
      </p>

      {canEdit && others.length > 0 ? (
        <div ref={root} className="relative mt-2 inline-block">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={state.picking}
            disabled={busy || !canAdd(state, others)}
            title={choices.length === 0 ? 'It already works with all your other bots.' : undefined}
            onClick={() => dispatch({ type: state.picking ? 'closePicker' : 'openPicker' })}
            className={`${buttonClass('secondary', 'sm')} inline-flex items-center gap-1`}
          >
            <Icon path={ICONS.plus} className="h-3.5 w-3.5" />
            Add a bot
          </button>
          {state.picking ? (
            <div
              role="menu"
              aria-label="Your other bots"
              className={`${menuClass()} absolute left-0 top-full z-20 mt-1 flex max-h-64 w-56 max-w-[80vw] flex-col overflow-y-auto p-1`}
            >
              {choices.map((bot) => (
                <MenuItem
                  key={bot.id}
                  onClick={() => void change({ type: 'add', id: bot.id })}
                  className="text-sm"
                >
                  <BotFace id={bot.id} name={bot.name} size="sm" />
                  <span className="min-w-0 truncate">{bot.name}</span>
                </MenuItem>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {canEdit && others.length === 0 ? (
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          You have no other bots for it to work with yet.
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
