'use client';

import { useReducer } from 'react';
import { Button, cardClass, Field, Input, Notice } from '@renkei/ui';
import { sendJsonFull } from '@/lib/fetch-json';
import {
  canSave,
  init,
  problem,
  reducer,
  saveRequest,
  type RoleLimits as Limits,
} from './role-limits.model';

/**
 * A role's token limits: a week's and a month's, under one Save. The
 * rules are role-limits.model.ts's.
 */
export default function RoleLimits({ roleId, limits }: { roleId: string; limits: Limits }) {
  const [state, dispatch] = useReducer(reducer, { roleId, limits }, init);
  const conflict = problem(state);

  async function save() {
    const request = saveRequest(state);
    if (!request) return;
    dispatch({ type: 'sent' });
    const answer = await sendJsonFull<{ limits?: Limits }>(request.url, 'PUT', request.body);
    if (answer.error !== null || !answer.data?.limits) {
      dispatch({ type: 'failed', error: answer.error ?? 'Could not save' });
      return;
    }
    dispatch({ type: 'saved', limits: answer.data.limits });
  }

  return (
    <section aria-labelledby="role-limits" className={cardClass()}>
      <h2 id="role-limits" className="mb-2 font-semibold">
        Token limits
      </h2>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field label="Weekly">
          {(id) => (
            <Input
              id={id}
              className="w-32"
              placeholder="No limit"
              autoComplete="off"
              value={state.weekly}
              onChange={(event) => dispatch({ type: 'weeklyTyped', text: event.target.value })}
            />
          )}
        </Field>
        <Field label="Monthly">
          {(id) => (
            <Input
              id={id}
              className="w-32"
              placeholder="No limit"
              autoComplete="off"
              value={state.monthly}
              onChange={(event) => dispatch({ type: 'monthlyTyped', text: event.target.value })}
            />
          )}
        </Field>
        <Button type="submit" disabled={!canSave(state)}>
          {state.sending ? 'Saving…' : 'Save'}
        </Button>
      </form>
      {(conflict ?? state.error) && (
        <Notice tone="error" className="mt-2">
          {conflict ?? state.error}
        </Notice>
      )}
    </section>
  );
}
