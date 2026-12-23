'use client';

/**
 * Admin › Briefings: the switch for everyone's Home briefing, the model
 * they are written with, and a row
 * per connector a briefing can read: whether it may, and the words its
 * digest is told to look for, which an operator can write over.
 *
 * What the form decides is briefing-admin.model.ts.
 */

import React, { useReducer } from 'react';
import { Button, Notice, Select, Textarea, cardClass } from '@renkei/ui';
import { reportFetchFailure } from '@/lib/fetch-json';
import {
  LOOK_FOR_MAX_CHARS,
  briefingAdminReducer,
  canSave,
  connectorsEnabled,
  initBriefingAdmin,
  isRewritten,
  modelChoices,
  parseView,
  refusalWords,
  saveRequest,
  tooLong,
  type BriefingAdminView,
} from './briefing-admin.model';

export function BriefingAdminForm({ initial }: { initial: BriefingAdminView }) {
  const [state, dispatch] = useReducer(briefingAdminReducer, initial, initBriefingAdmin);
  const on = connectorsEnabled(state);
  const over = tooLong(state);

  async function save() {
    dispatch({ type: 'sent' });
    try {
      const response = await fetch('/api/admin/briefing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(saveRequest(state)),
      });
      const body: unknown = await response.json().catch(() => null);
      const view = response.ok ? parseView(body) : null;
      if (view) {
        dispatch({ type: 'stored', view });
      } else {
        const problem = refusalWords(body);
        reportFetchFailure('PUT', '/api/admin/briefing', response.status, problem);
        dispatch({ type: 'failed', problem });
      }
    } catch (error) {
      reportFetchFailure('PUT', '/api/admin/briefing', 0, 'Could not reach the server', error);
      dispatch({ type: 'failed', problem: 'Could not save.' });
    }
  }

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <section className={cardClass()}>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={state.enabled}
            onChange={(event) => dispatch({ type: 'enabledSet', on: event.target.checked })}
          />
          <span>
            <span className="font-medium">People get a briefing on Home</span>
            <span className="block text-xs text-gray-500 dark:text-gray-400">
              Off, none is written for anyone and Home is the chat box. Each person can still turn
              their own off while this is on.
            </span>
          </span>
        </label>
      </section>

      <section className={cardClass()}>
        <label htmlFor="briefing-model" className="text-sm font-medium">
          Model for briefings
        </label>
        <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          Every briefing is read and written with this model, whichever one people pick for their
          chats. What it uses counts in the organization&rsquo;s usage, not against anyone&rsquo;s
          limit.
        </p>
        <Select
          id="briefing-model"
          disabled={!on}
          value={state.modelId ?? ''}
          onChange={(event) => dispatch({ type: 'modelPicked', value: event.target.value })}
          className="mt-2 w-full max-w-md"
        >
          {modelChoices(state.saved).map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </Select>
      </section>

      <fieldset disabled={!on} className={on ? 'space-y-3' : 'space-y-3 opacity-60'}>
        <legend className="text-sm font-semibold">What a briefing may read</legend>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          Each connector is read on its own, with only its reading tools, for the people who have it
          connected. The words say what to look for in it; write over them to suit how your
          organization uses it. Anyone can write their own over yours in their preferences.
        </p>
        {state.saved.connectors.map((connector) => {
          const draft = state.drafts[connector.key];
          if (!draft) return null;
          const wordsId = `briefing-words-${connector.key}`;
          return (
            <section key={connector.key} aria-label={connector.name} className={cardClass()}>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={draft.allowed}
                  onChange={(event) =>
                    dispatch({ type: 'allowedSet', key: connector.key, on: event.target.checked })
                  }
                />
                <span>
                  <span className="font-medium">{connector.name}</span>
                  <span className="block text-xs text-gray-500 dark:text-gray-400">
                    Read for {connector.holds}
                  </span>
                </span>
              </label>
              <div className={draft.allowed ? 'mt-3' : 'mt-3 opacity-60'}>
                <div className="flex items-baseline justify-between gap-3">
                  <label htmlFor={wordsId} className="text-sm font-medium">
                    What to look for
                  </label>
                  {isRewritten(state, connector.key) ? (
                    <Button
                      type="button"
                      variant="quiet"
                      size="sm"
                      onClick={() => dispatch({ type: 'wordsReset', key: connector.key })}
                    >
                      Put the built-in words back
                    </Button>
                  ) : (
                    <span className="text-xs text-gray-500 dark:text-gray-400">Built-in</span>
                  )}
                </div>
                <Textarea
                  id={wordsId}
                  rows={5}
                  disabled={!draft.allowed}
                  maxLength={LOOK_FOR_MAX_CHARS}
                  value={draft.words}
                  onChange={(event) =>
                    dispatch({ type: 'wordsTyped', key: connector.key, words: event.target.value })
                  }
                  className="mt-1 w-full"
                />
              </div>
            </section>
          );
        })}
      </fieldset>

      {over ? (
        <Notice tone="error">
          What to look for in {over} is longer than {LOOK_FOR_MAX_CHARS} characters.
        </Notice>
      ) : null}
      {state.problem ? <Notice tone="error">{state.problem}</Notice> : null}
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={!canSave(state)}>
          {state.status === 'saving' ? 'Saving…' : 'Save'}
        </Button>
        {state.status === 'saved' ? (
          <span role="status" className="text-sm text-gray-600 dark:text-gray-400">
            Saved.
          </span>
        ) : null}
      </div>
    </form>
  );
}
