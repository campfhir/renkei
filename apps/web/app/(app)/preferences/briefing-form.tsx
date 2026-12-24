'use client';

/**
 * Preferences › Briefing: whether Home opens with a briefing, when it is
 * written, which of the person's connectors it reads and what it looks
 * for in each. Off, Home is
 * the chat box alone and nothing is read in the background. What the form
 * decides is briefing-form.model.ts.
 */

import Link from 'next/link';
import { useReducer } from 'react';
import { BRIEFING_WORDS_MAX_CHARS, type BriefingPrefs } from '@renkei/user-prefs/prefs';
import { reportFetchFailure } from '@/lib/fetch-json';
import {
  briefingFormReducer,
  briefingRequest,
  canSave,
  detailsEnabled,
  initBriefingForm,
  isRewritten,
  refusalWords,
  saveLabel,
  wordsIn,
} from './briefing-form.model';
import { zoneName } from './time-zone-form.model';
import { Button, Notice, Textarea, buttonClass, cardClass, fieldClass } from '@renkei/ui';

/** A connector the briefing can read: its key, its name, what it holds, and what is looked for in it. */
export interface BriefingSourceOption {
  key: string;
  label: string;
  holds: string;
  /** The organization's words for what to look for, or the built-in ones where it wrote none. */
  standardWords: string;
}

/**
 * Two times side by side: two equal columns with a clear gap between them.
 * Each time is held to its column (`min-w-0` on the label and the field),
 * because a phone's own time picker is drawn wider than the field asks for
 * and would otherwise run up against its neighbour.
 */
const TIME_PAIR = 'mt-2 grid max-w-sm grid-cols-2 gap-6';

export default function BriefingForm({
  initial,
  sources,
  timeZone,
  offForEveryone = false,
  voiceOffered,
}: {
  initial: BriefingPrefs;
  /** The person's connectors that offer a summary. */
  sources: BriefingSourceOption[];
  /** The zone the times are read in; it is chosen on its own page. */
  timeZone: string;
  /** The organization has turned briefings off: what is chosen here waits until it turns them on. */
  offForEveryone?: boolean;
  /** The organization has a voice service, so it can be read aloud. */
  voiceOffered: boolean;
}) {
  const [state, dispatch] = useReducer(
    briefingFormReducer,
    { ...initial, sources },
    initBriefingForm
  );
  const { fields } = state;
  const on = detailsEnabled(state);

  async function save() {
    const request = briefingRequest(state);
    if ('error' in request) {
      dispatch({ type: 'failed', problem: request.error });
      return;
    }
    dispatch({ type: 'sent' });
    try {
      const response = await fetch(`/api/preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      if (response.ok) {
        dispatch({ type: 'stored' });
      } else {
        const problem = refusalWords(await response.json().catch(() => null));
        reportFetchFailure('PATCH', '/api/preferences', response.status, problem);
        dispatch({ type: 'failed', problem });
      }
    } catch (error) {
      reportFetchFailure('PATCH', '/api/preferences', 0, 'Could not reach the server', error);
      dispatch({ type: 'failed', problem: 'Could not save.' });
    }
  }

  return (
    <section aria-labelledby="briefing-heading" className={cardClass()}>
      <h3 id="briefing-heading" className="font-semibold">
        Your briefing
      </h3>
      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
        Twice a day, what is new for you is read and put together for your home page. It is read as
        you, from what you have connected, and does not count against your usage limits.
      </p>
      {offForEveryone ? (
        <Notice tone="warning" className="mt-3">
          Your organization has turned briefings off, so none is written for now. What you choose
          here is kept for when they are back on.
        </Notice>
      ) : null}

      <label className="mt-3 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={fields.enabled}
          onChange={(event) => dispatch({ type: 'enabledSet', on: event.target.checked })}
        />
        <span>
          Show a briefing on Home
          <span className="block text-xs text-gray-500 dark:text-gray-400">
            Off, Home is the chat box alone and nothing is read in the background.
          </span>
        </span>
      </label>

      <fieldset disabled={!on} className={on ? 'mt-4' : 'mt-4 opacity-60'}>
        <legend className="text-sm font-medium">When</legend>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Times are in {zoneName(timeZone)}.{' '}
          <Link href="/preferences/time-zone" className="underline">
            Change your time zone
          </Link>
        </p>
        <div className={TIME_PAIR}>
          <label className="block min-w-0 text-sm" htmlFor="briefing-morning">
            First
            <input
              id="briefing-morning"
              type="time"
              value={fields.morning}
              onChange={(event) =>
                dispatch({ type: 'timeTyped', which: 'morning', value: event.target.value })
              }
              className={`${fieldClass('sm')} mt-1 block min-w-0`}
            />
          </label>
          <label className="block min-w-0 text-sm" htmlFor="briefing-afternoon">
            Second
            <input
              id="briefing-afternoon"
              type="time"
              value={fields.afternoon}
              onChange={(event) =>
                dispatch({ type: 'timeTyped', which: 'afternoon', value: event.target.value })
              }
              className={`${fieldClass('sm')} mt-1 block min-w-0`}
            />
          </label>
        </div>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={fields.weekdaysOnly}
            onChange={(event) => dispatch({ type: 'weekdaysOnlySet', on: event.target.checked })}
          />
          <span>Weekdays only</span>
        </label>

        <p className="mt-5 text-sm font-medium">Your day</p>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          The hours Home draws your meetings over, and what counts as today when it is written.
        </p>
        <div className={TIME_PAIR}>
          <label className="block min-w-0 text-sm" htmlFor="briefing-day-from">
            Starts
            <input
              id="briefing-day-from"
              type="time"
              value={fields.dayFrom}
              onChange={(event) =>
                dispatch({ type: 'timeTyped', which: 'dayFrom', value: event.target.value })
              }
              className={`${fieldClass('sm')} mt-1 block min-w-0`}
            />
          </label>
          <label className="block min-w-0 text-sm" htmlFor="briefing-day-to">
            Ends
            <input
              id="briefing-day-to"
              type="time"
              value={fields.dayTo}
              onChange={(event) =>
                dispatch({ type: 'timeTyped', which: 'dayTo', value: event.target.value })
              }
              className={`${fieldClass('sm')} mt-1 block min-w-0`}
            />
          </label>
        </div>
      </fieldset>

      {voiceOffered ? (
        <fieldset disabled={!on} className={on ? 'mt-4' : 'mt-4 opacity-60'}>
          <legend className="text-sm font-medium">Hear it</legend>
          <label className="mt-2 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={fields.readAloud}
              onChange={(event) => dispatch({ type: 'readAloudSet', on: event.target.checked })}
            />
            <span>
              Read my briefing aloud
              <span className="block text-xs text-gray-500 dark:text-gray-400">
                Home gets a button to play it, and one to talk it through: it is read to you, then
                you ask about it out loud. Nothing plays until you press one. It uses the voice you
                chose under{' '}
                <Link href="/preferences/voice" className="underline">
                  Voice
                </Link>
                .
              </span>
            </span>
          </label>
        </fieldset>
      ) : null}

      {sources.length > 0 ? (
        <fieldset disabled={!on} className={on ? 'mt-4' : 'mt-4 opacity-60'}>
          <legend className="text-sm font-medium">What it reads</legend>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Open one to change what it looks for there. Your words are used from the next briefing
            on.
          </p>
          <ul className="mt-2 space-y-3">
            {sources.map((source) => (
              <li key={source.key}>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={!fields.excluded.includes(source.key)}
                    onChange={(event) =>
                      dispatch({
                        type: 'connectorSet',
                        key: source.key,
                        included: event.target.checked,
                      })
                    }
                  />
                  <span>
                    {source.label}
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      Your {source.holds}
                    </span>
                  </span>
                </label>
                {fields.excluded.includes(source.key) ? null : (
                  <details className="mt-1 ml-5 text-sm">
                    <summary className="cursor-pointer text-xs text-gray-600 dark:text-gray-400">
                      What to look for
                      {isRewritten(state, source.key) ? ' (your words)' : ''}
                    </summary>
                    <Textarea
                      aria-label={`What to look for in ${source.label}`}
                      rows={6}
                      maxLength={BRIEFING_WORDS_MAX_CHARS}
                      value={wordsIn(state, source.key)}
                      onChange={(event) =>
                        dispatch({
                          type: 'wordsTyped',
                          key: source.key,
                          words: event.target.value,
                        })
                      }
                      className="mt-2 w-full"
                    />
                    {isRewritten(state, source.key) ? (
                      <Button
                        variant="quiet"
                        size="sm"
                        onClick={() => dispatch({ type: 'wordsReset', key: source.key })}
                      >
                        Put the standard words back
                      </Button>
                    ) : null}
                  </details>
                )}
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={!canSave(state)}
          className={buttonClass()}
        >
          {saveLabel(state)}
        </button>
        {state.status === 'saved' ? <span className="text-sm text-green-700">Saved.</span> : null}
        {state.status === 'failed' ? (
          <span className="text-sm text-red-600 dark:text-red-400">
            {state.problem ?? 'Could not save.'}
          </span>
        ) : null}
      </div>
    </section>
  );
}
