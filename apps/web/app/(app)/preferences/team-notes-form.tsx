'use client';

/**
 * Preferences › Profile, Your teams: what the person's chats carry of
 * their teams, shown as it is and not edited here (the teams' leaders
 * write the contexts it is made from), and the person's own notes on it,
 * which are theirs to edit. What the form decides is
 * team-notes-form.model.ts.
 */

import { useReducer } from 'react';
import { recordOrNull } from '@renkei/guards';
import { Button, Textarea, cardClass, insetClass } from '@renkei/ui';
import { reportFetchFailure } from '@/lib/fetch-json';
import {
  canSave,
  initTeamNotes,
  refusalWords,
  requestBody,
  roomLeft,
  teamNotesReducer,
} from './team-notes-form.model';

const PATH = '/api/preferences/team-notes';

export default function TeamNotesForm({
  summary,
  notes,
  maxChars,
}: {
  summary: string;
  notes: string;
  maxChars: number;
}) {
  const [state, dispatch] = useReducer(teamNotesReducer, notes, initTeamNotes);
  const room = roomLeft(state, maxChars);

  async function save() {
    dispatch({ type: 'sent' });
    try {
      const response = await fetch(PATH, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody(state)),
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.ok) {
        const markdown = recordOrNull(body)?.markdown;
        dispatch({
          type: 'stored',
          markdown: typeof markdown === 'string' ? markdown : state.text,
        });
      } else {
        const problem = refusalWords(body);
        reportFetchFailure('PUT', PATH, response.status, problem);
        dispatch({ type: 'failed', problem });
      }
    } catch (error) {
      reportFetchFailure('PUT', PATH, 0, 'Could not reach the server', error);
      dispatch({ type: 'failed', problem: 'Could not save.' });
    }
  }

  return (
    <section aria-labelledby="teams-heading" className={cardClass()}>
      <h2 id="teams-heading" className="text-sm font-semibold">
        Your teams
      </h2>
      <pre
        aria-label="What chats know of your teams"
        className={`${insetClass()} mt-2 max-h-80 overflow-auto font-mono text-sm break-words whitespace-pre-wrap`}
      >
        {summary}
      </pre>

      <label htmlFor="team-notes" className="mt-4 block text-sm font-semibold">
        Your notes
      </label>
      <Textarea
        id="team-notes"
        rows={5}
        value={state.text}
        onChange={(event) => dispatch({ type: 'typed', text: event.target.value })}
        className="mt-2 w-full font-mono text-sm"
      />
      <p
        className={`mt-1 text-xs tabular-nums ${room.over ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}
      >
        {room.label}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button onClick={() => void save()} disabled={!canSave(state, maxChars)}>
          {state.status === 'saving' ? 'Saving…' : 'Save notes'}
        </Button>
        {state.status === 'saved' ? <span className="text-sm text-green-700">Saved.</span> : null}
        {state.problem ? (
          <span className="text-sm text-red-600 dark:text-red-400">{state.problem}</span>
        ) : null}
      </div>
    </section>
  );
}
