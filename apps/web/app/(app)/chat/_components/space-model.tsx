'use client';

/**
 * The model a space's new chats start on, a card on its Settings tab: a
 * chat space and a code space alike, and no card at all while there
 * is nothing to pick. Saved as it is picked. What it decides
 * is space-model.model.ts; this loads the org's models, sends the pick
 * and draws.
 */

import { useEffect, useId, useReducer } from 'react';
import { sendJsonFull } from '@/lib/fetch-json';
import { chatClient } from '@/lib/chat/client';
import {
  initSpaceModel,
  pickerOptions,
  pickerValue,
  spaceModelReducer,
  requestBody,
  showsPicker,
} from './space-model.model';
import { fieldClass } from '@renkei/ui';

export default function SpaceModel({
  space,
  className,
}: {
  space: { id: string; llmModelId: string | null };
  className: string;
}) {
  const [state, dispatch] = useReducer(spaceModelReducer, space, initSpaceModel);
  const selectId = useId();

  useEffect(() => {
    let live = true;
    void chatClient.models().then((result) => {
      if (live) dispatch({ type: 'modelsLoaded', models: result.data?.models ?? [] });
    });
    return () => {
      live = false;
    };
  }, []);

  if (!showsPicker(state)) return null;

  const pick = async (value: string) => {
    dispatch({ type: 'picked', value });
    const result = await sendJsonFull(`/api/spaces/${space.id}`, 'PATCH', requestBody(value));
    if (result.error) dispatch({ type: 'saveFailed', error: result.error });
    else dispatch({ type: 'saved' });
  };

  return (
    <section className={className}>
      <h2 className="mb-2 text-sm font-semibold">Model</h2>
      <label htmlFor={selectId} className="mb-1 block text-xs font-medium text-gray-500">
        Model — what new chats in this space start on
      </label>
      <select
        id={selectId}
        value={pickerValue(state)}
        disabled={state.saving}
        onChange={(event) => void pick(event.target.value)}
        className={fieldClass('sm')}
      >
        {pickerOptions(state).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {state.error ? (
        <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
          {state.error}
        </p>
      ) : null}
    </section>
  );
}
