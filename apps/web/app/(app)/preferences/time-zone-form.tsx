'use client';

/**
 * Preferences › Time zone: the zone the person's briefing and chats go by.
 * What the form decides is time-zone-form.model.ts.
 */

import { useReducer } from 'react';
import { Button, cardClass, fieldClass } from '@renkei/ui';
import { reportFetchFailure } from '@/lib/fetch-json';
import {
  FOLLOW_BROWSER,
  canSave,
  followLabel,
  initTimeZone,
  refusalWords,
  saveLabel,
  timeZoneReducer,
  timeZoneRequest,
  zoneName,
} from './time-zone-form.model';

export default function TimeZoneForm({
  initial,
  seen,
  zones,
}: {
  /** The zone they chose; null follows their browser. */
  initial: string | null;
  /** The zone their browser last said, when it has. */
  seen: string | null;
  /** The zones to choose from, listed by the server so both renders agree. */
  zones: string[];
}) {
  const [state, dispatch] = useReducer(timeZoneReducer, initial, initTimeZone);

  async function save() {
    dispatch({ type: 'sent' });
    try {
      const response = await fetch(`/api/preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(timeZoneRequest(state)),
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
    <section aria-labelledby="time-zone-heading" className={cardClass()}>
      <h3 id="time-zone-heading" className="font-semibold">
        Your time zone
      </h3>
      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
        When your briefing is written, and what today and yesterday mean in it and in your chats.
      </p>

      <label className="mt-3 block text-sm" htmlFor="time-zone">
        Time zone
      </label>
      <select
        id="time-zone"
        value={state.choice}
        disabled={state.status === 'saving'}
        onChange={(event) => dispatch({ type: 'chosen', choice: event.target.value })}
        className={`${fieldClass('sm')} mt-1 max-w-sm`}
      >
        <option value={FOLLOW_BROWSER}>{followLabel(seen)}</option>
        {zones.map((zone) => (
          <option key={zone} value={zone}>
            {zoneName(zone)}
          </option>
        ))}
      </select>
      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        Following your browser moves with you when you travel. A zone you choose stays put.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button onClick={() => void save()} disabled={!canSave(state)}>
          {saveLabel(state)}
        </Button>
        {state.status === 'saved' ? <span className="text-sm text-green-700">Saved.</span> : null}
        {state.status === 'failed' ? (
          <span className="text-sm text-red-600 dark:text-red-400">{state.problem}</span>
        ) : null}
      </div>
    </section>
  );
}
