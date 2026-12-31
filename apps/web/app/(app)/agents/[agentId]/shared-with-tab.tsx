'use client';

/**
 * Sharing on a bot's Team tab, its owner's only: who the bot is
 * shared with and what each of them can do, with the dialog that shares
 * it with one more person or changes how it is shared with one who has
 * it. What the tab does is sharing.model.ts; this makes the calls and
 * draws it.
 */

import { useEffect, useId, useReducer, useState } from 'react';
import TeamSharing from '@/components/team-sharing';
import { LoadingRegion, SkeletonList } from '@/components/skeleton';
import LocalTime from '@/components/local-time';
import Modal from '@/components/modal';
import { PersonCombobox } from '@/components/person-combobox';
import PersonFace from '@/components/person-face';
import { Icon, ICONS } from '@/components/icons';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { Button, Field, Notice, Select, cardClass } from '@renkei/ui';
import {
  ACCESS_CHOICES,
  CHANGES_CHOICES,
  WORKS_AS_YOU,
  asksAboutChanges,
  canSave,
  dialogWords,
  expiryChoices,
  init,
  listedShares,
  personLabel,
  pickablePeople,
  reducer,
  requestOf,
  shareLine,
  type DialogState,
  type Expiry,
  type Person,
  type Share,
  type SharingAction,
} from './sharing.model';

/** One question with a handful of answers, each with a line saying what it means. */
function Choices<T extends string>({
  legend,
  choices,
  value,
  disabled,
  onPick,
}: {
  legend: string;
  choices: readonly { value: T; label: string; detail: string }[];
  value: T;
  disabled: boolean;
  onPick: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className="space-y-2">
        {choices.map((choice) => (
          <label key={choice.value} className="flex items-start gap-2.5 text-sm">
            <input
              type="radio"
              name={name}
              checked={value === choice.value}
              disabled={disabled}
              onChange={() => onPick(choice.value)}
              className="mt-1 shrink-0"
            />
            <span className="min-w-0">
              <span className="font-medium">{choice.label}</span>
              <span className="block text-gray-600 dark:text-gray-400">{choice.detail}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function ShareDialog({
  dialog,
  people,
  dispatch,
  onSave,
}: {
  dialog: DialogState;
  people: Person[];
  dispatch: (action: SharingAction) => void;
  onSave: () => void;
}) {
  const words = dialogWords(dialog);
  return (
    <Modal title={words.title} onClose={() => dispatch({ type: 'dialogClosed' })}>
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave(dialog)) onSave();
        }}
      >
        {dialog.editing ? (
          <p className="text-sm">
            <span className="block text-gray-600 dark:text-gray-400">With</span>
            <span className="font-medium">
              {personLabel({
                name: dialog.editing.granteeName,
                email: dialog.editing.granteeEmail,
              })}
            </span>
          </p>
        ) : (
          <Field label="With">
            {(id) => (
              <PersonCombobox
                id={id}
                people={people}
                value={dialog.person}
                disabled={dialog.saving}
                onChange={(subject) => dispatch({ type: 'personPicked', subject })}
              />
            )}
          </Field>
        )}

        <Choices
          legend="They can"
          choices={ACCESS_CHOICES}
          value={dialog.access}
          disabled={dialog.saving}
          onPick={(access) => dispatch({ type: 'accessPicked', access })}
        />

        {asksAboutChanges(dialog) ? (
          <div>
            <Choices
              legend="If they ask for something that changes data"
              choices={CHANGES_CHOICES}
              value={dialog.changes}
              disabled={dialog.saving}
              onPick={(changes) => dispatch({ type: 'changesPicked', changes })}
            />
            <p className="mt-3 text-xs text-gray-600 dark:text-gray-400">{WORKS_AS_YOU}</p>
          </div>
        ) : null}

        <Field label="Shared for">
          {(id) => (
            <Select
              id={id}
              value={dialog.expiry}
              disabled={dialog.saving}
              onChange={(event) => {
                const picked = expiryChoices(dialog).find(
                  (choice) => choice.value === event.target.value
                );
                if (picked)
                  dispatch({ type: 'expiryPicked', expiry: picked.value satisfies Expiry });
              }}
            >
              {expiryChoices(dialog).map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </Select>
          )}
        </Field>

        {dialog.error ? <Notice tone="error">{dialog.error}</Notice> : null}

        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={dialog.saving}
            onClick={() => dispatch({ type: 'dialogClosed' })}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={!canSave(dialog)}>
            {words.save}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** One person the bot is shared with: who, what they can do, until when, and the two presses. */
function ShareRow({
  share,
  busy,
  onChange,
  onRemove,
}: {
  share: Share;
  busy: boolean;
  onChange: () => void;
  onRemove: () => void;
}) {
  const name = share.granteeName ?? share.granteeEmail ?? 'Someone';
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
      <PersonFace subject={share.granteeSubject} name={name} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={share.granteeEmail ?? undefined}>
          {name}
        </p>
        <p className="text-xs text-gray-600 dark:text-gray-400">
          {share.expired ? (
            <span className="font-medium text-amber-700 dark:text-amber-400">
              Ended — they no longer have it
            </span>
          ) : (
            <>
              {shareLine(share)}
              {share.expiresAt ? (
                <>
                  {' · until '}
                  <LocalTime at={share.expiresAt} format="date" />
                </>
              ) : null}
            </>
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          aria-label={`${share.expired ? 'Share again with' : 'Change for'} ${name}`}
          onClick={onChange}
        >
          {share.expired ? 'Share again' : 'Change'}
        </Button>
        <Button
          variant="danger"
          size="sm"
          disabled={busy}
          aria-label={`Remove ${name}`}
          onClick={onRemove}
        >
          Remove
        </Button>
      </div>
    </li>
  );
}

export default function SharedWithTab({ agentId }: { agentId: string }) {
  const [state, dispatch] = useReducer(reducer, undefined, init);
  const url = `/api/agents/${agentId}/access`;
  // Sharing with a team gives its people shares of their own: the list is read again.
  const [teamChanges, setTeamChanges] = useState(0);

  useEffect(() => {
    let current = true;
    void getJson<{ grants?: Share[]; people?: Person[] }>(url).then((answer) => {
      if (!current) return;
      if (answer.error !== null || !answer.data) {
        dispatch({ type: 'loadFailed', message: 'Who it is shared with could not be loaded.' });
        return;
      }
      dispatch({
        type: 'loaded',
        shares: answer.data.grants ?? [],
        people: answer.data.people ?? [],
      });
    });
    return () => {
      current = false;
    };
  }, [url, teamChanges]);

  const save = async (dialog: DialogState) => {
    dispatch({ type: 'saveSent' });
    const answer = await sendJsonFull<{ grants?: Share[] }>(
      url,
      'POST',
      requestOf(dialog, Date.now())
    );
    dispatch({
      type: 'saveAnswered',
      shares: answer.error === null ? (answer.data?.grants ?? null) : null,
      error: answer.error,
    });
  };

  const remove = async (shareId: string) => {
    dispatch({ type: 'removeSent', shareId });
    const answer = await sendJsonFull(`${url}/${shareId}`, 'DELETE');
    dispatch({ type: 'removeAnswered', shareId, error: answer.error });
  };

  const listed = listedShares(state);
  const rows = [...listed.live, ...listed.lapsed];
  return (
    <section aria-labelledby="bot-shared-with" className={cardClass()}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="bot-shared-with" className="text-sm font-semibold">
          Shared with
        </h2>
        <Button
          variant="secondary"
          disabled={state.shares === null}
          onClick={() => dispatch({ type: 'shareOpened' })}
          className="inline-flex items-center gap-1.5"
        >
          <Icon path={ICONS.share} />
          Share with someone
        </Button>
      </div>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
        People you share this bot with can ask it for things, or manage it with you. Whoever asks,
        it works as you.
      </p>

      <div className="mt-3">
        <TeamSharing
          kind="agent"
          resourceId={agentId}
          onChanged={() => setTeamChanges((count) => count + 1)}
        />
      </div>

      {state.error ? (
        <div className="mt-3">
          <Notice tone="error">{state.error}</Notice>
        </div>
      ) : null}

      <div className="mt-3">
        {state.loadError ? (
          <Notice tone="error">{state.loadError}</Notice>
        ) : state.shares === null ? (
          <LoadingRegion label="Loading who it is shared with…">
            <SkeletonList rows={2} />
          </LoadingRegion>
        ) : rows.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Only you have this bot for now.
          </p>
        ) : (
          <ul
            aria-label="People this bot is shared with"
            className="divide-y divide-gray-100 dark:divide-gray-900"
          >
            {rows.map((share) => (
              <ShareRow
                key={share.id}
                share={share}
                busy={state.removing !== null}
                onChange={() => dispatch({ type: 'changeOpened', shareId: share.id })}
                onRemove={() => void remove(share.id)}
              />
            ))}
          </ul>
        )}
      </div>

      {state.dialog ? (
        <ShareDialog
          dialog={state.dialog}
          people={pickablePeople(state)}
          dispatch={dispatch}
          onSave={() => state.dialog && void save(state.dialog)}
        />
      ) : null}
    </section>
  );
}
