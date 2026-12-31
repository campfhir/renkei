'use client';

/**
 * A team's name in its page's header, shown and edited in place: the box
 * a new team's page opens with, and the same box when a leader renames.
 * What it decides is team-name.model.ts; the caller makes the request.
 */

import { useReducer } from 'react';
import { Button, Input } from '@renkei/ui';
import {
  TEAM_NAME_MAX,
  canSave,
  initTeamName,
  isNew,
  nameRequest,
  teamNameReducer,
} from './team-name.model';

export default function TeamName({
  name,
  canEdit,
  onSave,
  onCancel,
}: {
  /** The name as kept; '' for a team not made yet. */
  name: string;
  canEdit: boolean;
  /** Keep the name: the name as kept, or why it was refused. */
  onSave: (request: { name: string }) => Promise<{ name: string } | { problem: string }>;
  /** Leaving the box of a team not made yet. */
  onCancel?: () => void;
}) {
  const [state, dispatch] = useReducer(teamNameReducer, name, initTeamName);

  async function save() {
    dispatch({ type: 'sent' });
    const outcome = await onSave(nameRequest(state));
    if ('problem' in outcome) dispatch({ type: 'failed', problem: outcome.problem });
    else dispatch({ type: 'stored', name: outcome.name });
  }

  if (!state.editing) {
    return (
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <h2 className="truncate text-lg font-semibold">{state.saved}</h2>
        {canEdit ? (
          <Button variant="quiet" size="sm" onClick={() => dispatch({ type: 'opened' })}>
            Rename
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <form
      className="min-w-0 flex-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave(state)) void save();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Team name"
          placeholder="Team name"
          autoFocus
          maxLength={TEAM_NAME_MAX}
          value={state.text}
          onChange={(event) => dispatch({ type: 'typed', text: event.target.value })}
          className="min-w-0 flex-1 font-semibold"
        />
        <Button type="submit" disabled={!canSave(state)}>
          {isNew(state) ? 'Create' : 'Save'}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            dispatch({ type: 'cancelled' });
            if (isNew(state)) onCancel?.();
          }}
        >
          Cancel
        </Button>
      </div>
      {state.problem ? (
        <p className="mt-1 text-sm text-red-600 dark:text-red-400">{state.problem}</p>
      ) : null}
    </form>
  );
}
