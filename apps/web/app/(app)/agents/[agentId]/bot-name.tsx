'use client';

/**
 * A bot's name at the top of its page. For its owner a pencil beside it
 * turns it into a box; Enter saves, Escape puts it back. What can be
 * saved and what a refused save leaves on screen are bot-name.model.ts.
 */

import { useReducer } from 'react';
import { IconButton, Input, buttonClass } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import { saveRefusal } from '@/lib/agents/save-refusal';
import type { StoredAgent } from '@/lib/agents/store';
import { sendJsonFull } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import {
  INITIAL,
  MAX_NAME_LENGTH,
  canSave,
  errorLine,
  reducer,
  requestBody,
} from './bot-name.model';

export default function BotName({
  agent,
  canEdit,
}: {
  agent: StoredAgent;
  canEdit: boolean;
}): React.ReactNode {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const { refresh, pending } = useRefresh();
  const busy = state.saving || pending;
  const error = errorLine(state);

  const save = async () => {
    const body = requestBody(agent, state);
    if (!body || !canSave(state, agent.name)) return;
    dispatch({ type: 'saveStarted' });
    const result = await sendJsonFull(`/api/agents/${agent.id}`, 'PUT', body);
    if (result.error) {
      dispatch({
        type: 'saveFailed',
        message: saveRefusal(result.data, 'It could not be renamed.'),
      });
      return;
    }
    dispatch({ type: 'saved' });
    refresh();
  };

  if (state.typed === null) {
    return (
      <div className="flex min-w-0 items-center gap-1">
        <h1 className="truncate text-xl font-bold">{agent.name}</h1>
        {canEdit ? (
          <IconButton
            label="Rename"
            title="Rename"
            size="sm"
            onClick={() => dispatch({ type: 'editStarted', name: agent.name })}
          >
            <Icon path={ICONS.pencil} className="h-4 w-4" />
          </IconButton>
        ) : null}
      </div>
    );
  }

  return (
    <form
      className="min-w-0"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {/* The page keeps its heading while the name is a box. */}
      <h1 className="sr-only">{agent.name}</h1>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Name"
          autoFocus
          uiSize="sm"
          className="w-56 max-w-full"
          maxLength={MAX_NAME_LENGTH}
          value={state.typed}
          disabled={busy}
          onChange={(event) => dispatch({ type: 'typed', name: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'Escape') dispatch({ type: 'cancelled' });
          }}
        />
        <button
          type="submit"
          disabled={!canSave(state, agent.name) || pending}
          className={buttonClass('primary', 'sm')}
        >
          Save
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => dispatch({ type: 'cancelled' })}
          className={buttonClass('secondary', 'sm')}
        >
          Cancel
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </form>
  );
}
