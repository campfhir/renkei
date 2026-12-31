'use client';

/**
 * Preferences › Profile, About you: what the person has told Renkei about
 * themselves, as the markdown they keep, edited in place; and the
 * conversation that helps them write it, in a dialog of its own. What the
 * form decides is about-form.model.ts.
 */

import { useCallback, useReducer } from 'react';
import { recordOrNull } from '@renkei/guards';
import { Button, Textarea, cardClass } from '@renkei/ui';
import { reportFetchFailure } from '@/lib/fetch-json';
import {
  aboutFormReducer,
  canOpenChat,
  canSave,
  initAboutForm,
  refusalWords,
  requestBody,
  roomLeft,
  saveLabel,
} from './about-form.model';
import AboutSheet from '../chat/_components/about-sheet';

const PATH = '/api/preferences/context';

export default function AboutForm({ initial, maxChars }: { initial: string; maxChars: number }) {
  const [state, dispatch] = useReducer(aboutFormReducer, initial, initAboutForm);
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

  // The conversation saved: the box shows the document as it now reads.
  const rewritten = useCallback(async () => {
    const response = await fetch(PATH).catch(() => null);
    const body: unknown = response?.ok ? await response.json().catch(() => null) : null;
    const markdown = recordOrNull(body)?.markdown;
    if (typeof markdown === 'string') dispatch({ type: 'rewritten', markdown });
  }, []);
  const closeChat = useCallback(() => dispatch({ type: 'chatClosed' }), []);

  return (
    <section aria-labelledby="about-heading" className={cardClass()}>
      <label id="about-heading" htmlFor="about-markdown" className="text-sm font-semibold">
        About you
      </label>
      <Textarea
        id="about-markdown"
        rows={16}
        value={state.text}
        onChange={(event) => dispatch({ type: 'typed', text: event.target.value })}
        placeholder={'# Role\n\n# What I work on\n\n# How I like answers'}
        className="mt-2 w-full font-mono text-sm"
      />
      <p
        className={`mt-1 text-xs tabular-nums ${room.over ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}
      >
        {room.label}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button onClick={() => void save()} disabled={!canSave(state, maxChars)}>
          {saveLabel(state)}
        </Button>
        <Button
          variant="secondary"
          onClick={() => dispatch({ type: 'chatOpened' })}
          disabled={!canOpenChat(state)}
        >
          Update with questions
        </Button>
        {state.status === 'saved' ? <span className="text-sm text-green-700">Saved.</span> : null}
        {state.problem ? (
          <span className="text-sm text-red-600 dark:text-red-400">{state.problem}</span>
        ) : null}
      </div>
      {state.asking ? <AboutSheet onClose={closeChat} onSaved={() => void rewritten()} /> : null}
    </section>
  );
}
