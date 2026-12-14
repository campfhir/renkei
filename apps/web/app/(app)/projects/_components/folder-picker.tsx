'use client';

/**
 * The dialog a project manager chooses the project's SharePoint folder
 * in: sites by name, a site's libraries, then folders as deep as wanted.
 * What each step asks and what "Keep files here" sends is
 * folder-picker.model.ts's; SharePoint shows them only what they may open.
 */

import { useEffect, useReducer } from 'react';
import { Button, Input, MenuItem, Notice } from '@renkei/ui';
import Modal from '@/components/modal';
import { getJson } from '@/lib/fetch-json';
import type { FolderOption } from '@/lib/projects/sharepoint';
import {
  canChoose,
  chooseCall,
  crumbs,
  emptyLine,
  initPicker,
  listOf,
  optionsUrl,
  pickerReducer,
} from './folder-picker.model';
import type { Call } from './project-screen.model';

const MUTED = 'text-sm text-gray-600 dark:text-gray-400';
const CRUMB = 'text-blue-600 hover:underline dark:text-blue-400';

export default function FolderPicker({
  projectId,
  busy,
  refusal,
  onChoose,
  onClose,
}: {
  projectId: string;
  busy: boolean;
  /** Why the folder chosen last was not taken; null when nothing was refused. */
  refusal: string | null;
  onChoose: (call: Call) => void;
  onClose: () => void;
}) {
  const [state, dispatch] = useReducer(pickerReducer, undefined, initPicker);
  const url = optionsUrl(projectId, state);

  useEffect(() => {
    dispatch({ type: 'asked', url });
    void getJson<{ options: FolderOption[] }>(url).then((result) => {
      if (result.data) dispatch({ type: 'answered', url, options: result.data.options });
      else
        dispatch({
          type: 'refused',
          url,
          error: result.error ?? 'SharePoint could not be reached just now.',
        });
    });
  }, [url]);

  const steps = crumbs(state);
  const list = listOf(state);
  const call = chooseCall(projectId, state);

  return (
    <Modal
      title="Keep files in SharePoint"
      subtitle="Files added to the project from now on go to the folder you choose."
      size="lg"
      onClose={onClose}
    >
      <nav aria-label="Where you are" className="flex flex-wrap items-center gap-x-1.5 text-sm">
        {steps.length === 0 ? (
          <span className="font-medium">Sites</span>
        ) : (
          <button
            type="button"
            className={CRUMB}
            onClick={() => dispatch({ type: 'backTo', depth: 0 })}
          >
            Sites
          </button>
        )}
        {steps.map((step, index) => (
          <span key={step.id} className="flex items-center gap-x-1.5">
            <span aria-hidden className="text-gray-400">
              ›
            </span>
            {index === steps.length - 1 ? (
              <span className="font-medium">{step.name}</span>
            ) : (
              <button
                type="button"
                className={CRUMB}
                onClick={() => dispatch({ type: 'backTo', depth: index + 1 })}
              >
                {step.name}
              </button>
            )}
          </span>
        ))}
      </nav>

      {list === 'sites' ? (
        <Input
          className="mt-3"
          type="search"
          aria-label="Find a site"
          placeholder="Find a site by name"
          value={state.query}
          onChange={(event) => dispatch({ type: 'typed', query: event.target.value })}
        />
      ) : null}

      {(state.error ?? refusal) ? (
        <Notice tone="error" className="mt-3">
          {state.error ?? refusal}
        </Notice>
      ) : null}

      <div className="mt-3 max-h-72 min-h-24 overflow-y-auto" aria-busy={state.asking !== null}>
        {state.options.length > 0 ? (
          <ul
            aria-label={list === 'sites' ? 'Sites' : list === 'libraries' ? 'Libraries' : 'Folders'}
          >
            {state.options.map((option) => (
              <li key={option.id}>
                <MenuItem role="button" onClick={() => dispatch({ type: 'opened', option })}>
                  {option.name}
                </MenuItem>
              </li>
            ))}
          </ul>
        ) : state.asking !== null ? (
          <p className={MUTED}>Looking in SharePoint…</p>
        ) : state.error ? null : (
          <p className={MUTED}>{emptyLine(state)}</p>
        )}
      </div>

      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={!canChoose(state) || busy}
          onClick={() => (call ? onChoose(call) : undefined)}
        >
          Keep files here
        </Button>
      </div>
    </Modal>
  );
}
