'use client';

/**
 * "Open to" on the Team tab of a bot the organization owns: the people and
 * roles who may ask it. An admin's alone; the rules are
 * open-to.model.ts's, and a person's own bot has "Shared with" here
 * instead (shared-with-tab.tsx).
 */

import { useReducer } from 'react';
import { PeopleCombobox } from '@/components/person-combobox';
import { sendJsonFull } from '@/lib/fetch-json';
import { Button, MultiSelect, Notice } from '@renkei/ui';
import {
  canSave,
  initOpenTo,
  openToLine,
  openToReducer,
  saveRequestOf,
  type Audience,
  type Person,
} from './open-to.model';

export default function OpenToTab({
  agentId,
  audience,
  people,
  roles,
}: {
  agentId: string;
  audience: Audience;
  people: Person[];
  /** Every role there is, to open the bot to. */
  roles: { id: string; name: string }[];
}) {
  const [state, dispatch] = useReducer(openToReducer, audience, initOpenTo);

  const save = async () => {
    const request = saveRequestOf(agentId, state);
    dispatch({ type: 'saveStarted' });
    const answer = await sendJsonFull<{ audience?: Audience }>(request.url, 'PUT', request.body);
    if (answer.error !== null || !answer.data?.audience) {
      dispatch({
        type: 'saveFailed',
        message: answer.error ?? 'Who it is open to could not be saved.',
      });
      return;
    }
    dispatch({ type: 'saved', audience: answer.data.audience });
  };

  return (
    <section aria-labelledby="open-to-heading" className="space-y-4">
      <div>
        <h2 id="open-to-heading" className="text-base font-semibold">
          Open to
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-400">{openToLine(state)}</p>
      </div>
      <div>
        <p className="mb-1.5 text-sm font-medium">People</p>
        <PeopleCombobox
          label="People"
          people={people}
          chosen={state.subjects}
          onChange={(subjects) => dispatch({ type: 'peoplePicked', subjects })}
          disabled={state.saving}
        />
      </div>
      <div>
        <p className="mb-1.5 text-sm font-medium">Roles</p>
        <MultiSelect
          label="Roles"
          options={roles.map(({ id, name }) => ({ id, label: name }))}
          chosen={state.roleIds}
          onChange={(roleIds) => dispatch({ type: 'rolesPicked', roleIds })}
          placeholder="No roles"
          addHint="Add a role"
        />
      </div>
      <p className="text-xs text-gray-600 dark:text-gray-400">
        These people, and whoever holds one of these roles, can message this bot and bring it into
        their chats. It works for whoever asked: through the organization’s accounts that are open
        to them, on their token limit, and a change it prepares waits for them. They do not see how
        it is set up. Admins can always ask it and change it.
      </p>
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      <div className="flex items-center gap-3">
        <Button variant="primary" disabled={!canSave(state)} onClick={() => void save()}>
          {state.saving ? 'Saving…' : 'Save'}
        </Button>
        {state.justSaved ? (
          <span role="status" className="text-sm text-gray-600 dark:text-gray-400">
            Saved.
          </span>
        ) : null}
      </div>
    </section>
  );
}
