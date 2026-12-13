'use client';

/**
 * The organization's connector accounts, for an admin: the list by
 * product, and the dialog that adds one or changes one. What the page
 * does is accounts.model.ts; this makes the calls and draws it.
 */

import { useId, useReducer } from 'react';
import ChipListInput, { type ChipOption } from '@/components/chip-list-input';
import Modal from '@/components/modal';
import { sendJsonFull } from '@/lib/fetch-json';
import { Badge, Button, Field, Input, Notice, Select, buttonClass, cardClass } from '@renkei/ui';
import { CEILING_CHOICES, productOf } from '@/lib/organization-accounts/rules';
import {
  accountLine,
  accountsByProduct,
  canSave,
  ceilingChangeNote,
  dialogWords,
  init,
  personLabel,
  productChoices,
  problemText,
  reducer,
  removalAsked,
  requestOf,
  signInHref,
  type Account,
  type Action,
  type DialogState,
  type Person,
  type SalesforceOrgChoice,
} from './accounts.model';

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

function AccountDialog({
  dialog,
  people,
  orgs,
  signOutNote,
  dispatch,
  onSave,
}: {
  dialog: DialogState;
  /** What saving will sign out, when the ceiling changes on a signed-in SharePoint account. */
  signOutNote: string | null;
  people: Person[];
  orgs: SalesforceOrgChoice[];
  dispatch: (action: Action) => void;
  onSave: () => void;
}) {
  const words = dialogWords(dialog);

  /** The organization's people matching what was typed, as the picker's options. */
  async function loadPeople(query: string): Promise<ChipOption[]> {
    const wanted = query.trim().toLowerCase();
    return people
      .filter(
        (person) =>
          !wanted ||
          personLabel(person).toLowerCase().includes(wanted) ||
          person.email.toLowerCase().includes(wanted)
      )
      .slice(0, 50)
      .map((person) => ({ key: person.subject, label: personLabel(person), hint: person.email }));
  }

  async function loadGroups(query: string): Promise<ChipOption[]> {
    const response = await fetch(`/api/admin/idp-groups?q=${encodeURIComponent(query)}`);
    if (!response.ok) throw new Error('Could not load the groups seen at sign-in.');
    const body: { groups?: ChipOption[] } = await response.json();
    return body.groups ?? [];
  }

  return (
    <Modal title={words.title} size="lg" onClose={() => dispatch({ type: 'dialogClosed' })}>
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave(dialog)) onSave();
        }}
      >
        {dialog.editing ? null : (
          <Field label="Account of">
            {(id) => (
              <Select
                id={id}
                value={dialog.product}
                disabled={dialog.saving}
                onChange={(event) => {
                  const product = productOf(event.target.value);
                  if (product) dispatch({ type: 'productPicked', product });
                }}
              >
                {productChoices(orgs).map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}

        {!dialog.editing && dialog.product === 'salesforce' ? (
          <Field label="Salesforce org">
            {(id) => (
              <Select
                id={id}
                value={dialog.org}
                disabled={dialog.saving}
                onChange={(event) => dispatch({ type: 'orgPicked', org: event.target.value })}
              >
                <option value="">Choose an org</option>
                {orgs.map((org) => (
                  <option key={org.key} value={org.key}>
                    {org.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}

        <Field label="Name">
          {(id) => (
            <Input
              id={id}
              value={dialog.name}
              maxLength={80}
              disabled={dialog.saving}
              placeholder="Service desk robot"
              onChange={(event) => dispatch({ type: 'nameTyped', name: event.target.value })}
            />
          )}
        </Field>

        <Choices
          legend="The most a bot can do through it"
          choices={CEILING_CHOICES}
          value={dialog.ceiling}
          disabled={dialog.saving}
          onPick={(ceiling) => dispatch({ type: 'ceilingPicked', ceiling })}
        />
        {signOutNote ? <Notice tone="warning">{signOutNote}</Notice> : null}

        <div className="space-y-3">
          <p className="text-sm font-medium">Who can use it</p>
          <ChipListInput
            label="People"
            values={dialog.subjects}
            onChange={(subjects) => dispatch({ type: 'peoplePicked', subjects })}
            allowFreeText={false}
            loadOptions={loadPeople}
            browseLabel="Choose people"
            searchPlaceholder="Search by name or email"
            emptyMeans="No one by name."
            disabled={dialog.saving}
          />
          <ChipListInput
            label="Groups"
            values={dialog.groups}
            onChange={(groups) => dispatch({ type: 'groupsPicked', groups })}
            loadOptions={loadGroups}
            browseLabel="Choose from groups seen at sign-in"
            placeholder="Type a group and press Enter"
            emptyMeans="No groups."
            disabled={dialog.saving}
          />
          <p className="text-xs text-gray-600 dark:text-gray-400">
            Only these people, and the members of these groups, can have a bot use this account.
            Someone who has connected their own account keeps using their own.
          </p>
        </div>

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

/** One account: its name, what it is, whether it is signed in, and the presses. */
function AccountRow({
  account,
  people,
  orgs,
  busy,
  onChange,
  onRemove,
}: {
  account: Account;
  people: Person[];
  orgs: SalesforceOrgChoice[];
  busy: boolean;
  onChange: () => void;
  onRemove: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <span className="truncate">{account.name}</span>
          {account.connectedAs ? (
            <Badge tone="green">Signed in as {account.connectedAs}</Badge>
          ) : (
            <Badge tone="amber">Not signed in yet</Badge>
          )}
        </p>
        <p className="text-xs text-gray-600 dark:text-gray-400">
          {accountLine(account, people, orgs)}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <a
          href={signInHref(account.id)}
          className={buttonClass(account.connectedAs ? 'secondary' : 'primary', 'sm')}
          aria-label={`${account.connectedAs ? 'Sign in again for' : 'Sign in for'} ${account.name}`}
        >
          {account.connectedAs ? 'Sign in again' : 'Sign in'}
        </a>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          aria-label={`Change ${account.name}`}
          onClick={onChange}
        >
          Change
        </Button>
        <Button
          variant="danger"
          size="sm"
          disabled={busy}
          aria-label={`Remove ${account.name}`}
          onClick={onRemove}
        >
          Remove
        </Button>
      </div>
    </li>
  );
}

export default function AccountsClient({
  initialAccounts,
  people,
  orgs,
  problem,
}: {
  initialAccounts: Account[];
  people: Person[];
  /** The organization's Salesforce orgs: an account of Salesforce is an account of one. */
  orgs: SalesforceOrgChoice[];
  /** Why the product sent the admin back without signing in, when it did. */
  problem: string | null;
}) {
  const [state, dispatch] = useReducer(reducer, initialAccounts, init);
  const cameBack = problemText(problem);
  const asked = removalAsked(state);
  const groups = accountsByProduct(state);

  const save = async (dialog: DialogState) => {
    dispatch({ type: 'saveSent' });
    const request = requestOf(dialog);
    const answer = await sendJsonFull<{ account?: Account }>(
      request.url,
      request.method,
      request.body
    );
    dispatch({
      type: 'saveAnswered',
      account: answer.error === null ? (answer.data?.account ?? null) : null,
      error: answer.error,
    });
  };

  const remove = async (accountId: string) => {
    dispatch({ type: 'removeSent' });
    const answer = await sendJsonFull(`/api/admin/organization-accounts/${accountId}`, 'DELETE');
    dispatch({ type: 'removeAnswered', accountId, error: answer.error });
  };

  return (
    <div className="space-y-4">
      {cameBack ? <Notice tone="error">{cameBack}</Notice> : null}
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}

      <div className="flex justify-end">
        <Button onClick={() => dispatch({ type: 'addOpened' })}>Add an account</Button>
      </div>

      {groups.length === 0 ? (
        <div className={cardClass()}>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            No organization accounts yet. Add one, then sign its service account in.
          </p>
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.product} aria-label={group.label} className={cardClass()}>
            <h2 className="text-sm font-semibold">{group.label}</h2>
            <ul className="mt-1 divide-y divide-gray-200 dark:divide-gray-800">
              {group.accounts.map((account) => (
                <AccountRow
                  key={account.id}
                  account={account}
                  people={people}
                  orgs={orgs}
                  busy={state.removeSent !== null}
                  onChange={() => dispatch({ type: 'changeOpened', accountId: account.id })}
                  onRemove={() => dispatch({ type: 'removeAsked', accountId: account.id })}
                />
              ))}
            </ul>
          </section>
        ))
      )}

      {state.dialog ? (
        <AccountDialog
          dialog={state.dialog}
          signOutNote={ceilingChangeNote(state)}
          people={people}
          orgs={orgs}
          dispatch={dispatch}
          onSave={() => state.dialog && void save(state.dialog)}
        />
      ) : null}

      {asked ? (
        <Modal
          title={`Remove ${asked.name}?`}
          size="sm"
          onClose={() => dispatch({ type: 'removeDropped' })}
        >
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Bots using this account lose it at once, and its service account is signed out of
            Renkei.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={state.removeSent !== null}
              onClick={() => dispatch({ type: 'removeDropped' })}
            >
              Cancel
            </Button>
            <Button
              variant="dangerSolid"
              disabled={state.removeSent !== null}
              onClick={() => void remove(asked.id)}
            >
              Remove
            </Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
