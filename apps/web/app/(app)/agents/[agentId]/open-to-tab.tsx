'use client';

/**
 * "Open to" on the Team tab of a bot the organization owns: the people and
 * groups who may ask it. An admin's alone; the rules are
 * open-to.model.ts's, and a person's own bot has "Shared with" here
 * instead (shared-with-tab.tsx).
 */

import { useReducer } from 'react';
import ChipListInput, { type ChipOption } from '@/components/chip-list-input';
import { sendJsonFull } from '@/lib/fetch-json';
import { Button, Notice } from '@renkei/ui';
import {
  canSave,
  initOpenTo,
  openToLine,
  openToReducer,
  personLabel,
  saveRequestOf,
  type Audience,
  type Person,
} from './open-to.model';

export default function OpenToTab({
  agentId,
  audience,
  people,
}: {
  agentId: string;
  audience: Audience;
  people: Person[];
}) {
  const [state, dispatch] = useReducer(openToReducer, audience, initOpenTo);

  /** The organization's people matching what was typed, as the picker's options. */
  async function loadPeople(query: string): Promise<ChipOption[]> {
    const wanted = query.trim().toLowerCase();
    return people
      .filter(
        (person) =>
          !wanted ||
          personLabel(person).toLowerCase().includes(wanted) ||
          person.email.toLowerCase().includes(wanted)
      )
      .slice(0, 50)
      .map((person) => ({ key: person.subject, label: personLabel(person), hint: person.email }));
  }

  async function loadGroups(query: string): Promise<ChipOption[]> {
    const response = await fetch(`/api/admin/idp-groups?q=${encodeURIComponent(query)}`);
    if (!response.ok) throw new Error('Could not load the groups seen at sign-in.');
    const body: { groups?: ChipOption[] } = await response.json();
    return body.groups ?? [];
  }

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
      <ChipListInput
        label="People"
        values={state.subjects}
        onChange={(subjects) => dispatch({ type: 'peoplePicked', subjects })}
        allowFreeText={false}
        loadOptions={loadPeople}
        browseLabel="Choose people"
        searchPlaceholder="Search by name or email"
        emptyMeans="No one by name."
        disabled={state.saving}
      />
      <ChipListInput
        label="Groups"
        values={state.groups}
        onChange={(groups) => dispatch({ type: 'groupsPicked', groups })}
        loadOptions={loadGroups}
        browseLabel="Choose from groups seen at sign-in"
        placeholder="Type a group and press Enter"
        emptyMeans="No groups."
        disabled={state.saving}
      />
      <p className="text-xs text-gray-600 dark:text-gray-400">
        These people, and the members of these groups, can message this bot and bring it into their
        chats. It works for whoever asked: through the organization’s accounts that are open to
        them, on their token limit, and a change it prepares waits for them. They do not see how it
        is set up. Admins can always ask it and change it.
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
