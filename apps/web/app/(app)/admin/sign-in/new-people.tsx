'use client';

/**
 * "New people" on Organization › Sign-in: the roles a person is given
 * the first time they sign in, for each way there is to sign in. The
 * rules are new-people.model.ts's.
 */

import { useReducer } from 'react';
import { Button, MultiSelect, Notice, cardClass } from '@renkei/ui';
import { sendJson } from '@/lib/fetch-json';
import {
  canSave,
  init,
  reducer,
  rolesOf,
  saveBody,
  type RoleChoice,
  type Way,
} from './new-people.model';

export default function NewPeople(props: {
  ways: Way[];
  roles: RoleChoice[];
  defaults: Record<string, string[]>;
}) {
  const [state, dispatch] = useReducer(reducer, props, init);

  async function save() {
    dispatch({ type: 'sent' });
    const error = await sendJson('/api/admin/sign-in-defaults', 'PUT', saveBody(state));
    dispatch(error ? { type: 'failed', error } : { type: 'saved' });
  }

  return (
    <section aria-label="New people" className={`${cardClass()} mt-6 text-sm`}>
      <h2 className="mb-3 text-base font-semibold">New people</h2>
      <ul className="space-y-3">
        {state.ways.map((way) => (
          <li key={way.id} className="grid items-center gap-2 sm:grid-cols-[12rem_1fr]">
            <span className="font-medium">{way.label}</span>
            <MultiSelect
              label={`Roles for ${way.label}`}
              options={state.roles.map(({ id, name }) => ({ id, label: name }))}
              chosen={rolesOf(state, way.id)}
              onChange={(roleIds) => dispatch({ type: 'rolesChosen', way: way.id, roleIds })}
              placeholder="No role"
              addHint="Add a role"
            />
          </li>
        ))}
      </ul>
      {state.error && (
        <Notice tone="error" className="mt-3">
          {state.error}
        </Notice>
      )}
      <div className="mt-4 flex justify-end">
        <Button variant="primary" disabled={!canSave(state)} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </section>
  );
}
