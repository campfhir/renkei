'use client';

/**
 * The project screen's dialogs, one at a time: the project's details, a
 * milestone, a deliverable, a person, and the yes-or-no before a person
 * or the project goes. Which is open, and what its Save sends, is
 * project-screen.model.ts's.
 */

import { useCallback, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import Modal from '@/components/modal';
import { Icon, ICONS } from '@/components/icons';
import {
  Field,
  IconButton,
  Input,
  MenuItem,
  useMenu,
  menuClass,
  menuItemClass,
  Select,
  phaseBgClass,
  Textarea,
} from '@renkei/ui';
import { MILESTONE_COLOURS } from '@/lib/projects/plan';
import { choiceChip } from './choice-chip';
import {
  APPROVAL_RULE_LABEL,
  APPROVAL_RULES,
  isApprovalRule,
  CHARTER_LINE_MAX_CHARS,
  CHARTER_LISTS,
  CHARTER_WHY_LABEL,
  CHARTER_WHY_MAX_CHARS,
} from '@/lib/projects/charter';
import { isProjectRole, ROLE_LABEL, ROLE_PURPOSE, type ProjectRole } from '@/lib/projects/roles';
import { CLOSED_LABEL, CLOSED_MEANS, CLOSING_NOTE_MAX_CHARS } from '@/lib/projects/closing';
import { DialogFooter } from '../../chat/_components/chat-nav';
import { personName } from '../../chat/_components/share-modal.model';
import {
  bringable,
  calls,
  formCall,
  memberSuggestions,
  offers,
  ownerOptions,
  roleOptions,
  type Form,
  type FormField,
  closingOffers,
} from './project-screen.model';
import type { TabProps } from './project-screen';

/** A menu row that deletes. */
const DELETE = 'text-red-700 dark:text-red-400';

const CLOSED_WAYS = ['completed', 'cancelled'] as const;

const TITLE: Record<Form['kind'], string> = {
  project: 'Project details',
  deleteProject: 'Delete this project?',
  close: 'Close this project',
  milestone: 'Add a milestone',
  editMilestone: 'Edit milestone',
  deliverable: 'Add a deliverable',
  editDeliverable: 'Edit deliverable',
  assign: 'Assign deliverable',
  person: 'Add a person',
  editPerson: 'Change role',
  removePerson: 'Take off the project?',
  bot: 'Bring in a bot',
  removeBot: 'Take this bot off the project?',
  milestoneColour: 'Colour',
  sponsors: 'Sponsors',
  overrideCharter: 'Approve on the sponsors’ behalf?',
  charter: 'Project charter',
  withdrawCharter: 'Throw this draft away?',
  returnCharter: 'Send the charter back',
  sendBack: 'Send back with a note',
  doneWhen: 'What done looks like',
  blocked: 'Mark as blocked',
};

const SAVE: Record<Form['kind'], string> = {
  project: 'Save',
  deleteProject: 'Delete project',
  close: 'Close project',
  milestone: 'Add milestone',
  editMilestone: 'Save',
  deliverable: 'Add deliverable',
  editDeliverable: 'Save',
  assign: 'Assign',
  person: 'Add to project',
  editPerson: 'Save',
  removePerson: 'Remove',
  bot: 'Bring in',
  removeBot: 'Take off',
  milestoneColour: 'Save',
  sponsors: 'Save',
  overrideCharter: 'Approve',
  charter: 'Save draft',
  withdrawCharter: 'Throw away',
  returnCharter: 'Send back',
  sendBack: 'Send back',
  doneWhen: 'Save',
  blocked: 'Mark blocked',
};

export default function ProjectForms({ state, dispatch, act, today }: TabProps) {
  const { form, project, me, busy } = state;
  if (!form) return null;
  const close = () => dispatch({ type: 'closed' });
  // A date field is read again as it is left: a phone's picker can fill an
  // empty one with today and say nothing, and Save would then send it empty.
  const set = (field: FormField) => (event: { target: { value: string } }) =>
    dispatch({ type: 'fieldChanged', field, value: event.target.value });
  const to = calls(project.id);
  const leaving = form.kind === 'removePerson' && form.subject === me;
  const danger =
    form.kind === 'deleteProject' ||
    form.kind === 'removePerson' ||
    form.kind === 'removeBot' ||
    form.kind === 'withdrawCharter';

  let fields: ReactNode;
  switch (form.kind) {
    case 'project':
      fields = (
        <>
          <Field label="Name">
            {(id) => (
              <Input id={id} autoFocus value={form.name} onChange={set('name')} maxLength={200} />
            )}
          </Field>
          <Field label="What it is for">
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                value={form.goal}
                onChange={set('goal')}
                maxLength={2000}
              />
            )}
          </Field>
          <Field label="Needs to be done by">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={form.targetDate}
                onChange={set('targetDate')}
                onBlur={set('targetDate')}
              />
            )}
          </Field>
        </>
      );
      break;
    case 'deleteProject':
      fields = (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          <strong className="font-semibold text-gray-900 dark:text-gray-100">{project.name}</strong>{' '}
          goes for everyone on it, with its plan. This cannot be undone.
        </p>
      );
      break;
    case 'close':
      fields = (
        <>
          <div role="radiogroup" aria-label="How it ended" className="grid gap-2 sm:grid-cols-2">
            {CLOSED_WAYS.map((way) => (
              <button
                key={way}
                type="button"
                role="radio"
                aria-checked={form.as === way}
                onClick={() => dispatch({ type: 'fieldChanged', field: 'as', value: way })}
                className={`rounded-lg border px-3 py-2 text-left text-sm ${
                  form.as === way
                    ? 'border-blue-600 bg-blue-50 dark:border-blue-400 dark:bg-blue-950/40'
                    : 'border-gray-300 dark:border-gray-700'
                }`}
              >
                <span className="block font-medium">{CLOSED_LABEL[way]}</span>
                <span className="text-gray-600 dark:text-gray-400">{CLOSED_MEANS[way]}</span>
              </button>
            ))}
          </div>
          <Field
            label={form.as === 'cancelled' ? 'Why it was cancelled' : 'A closing note'}
            hint={
              form.as === 'cancelled'
                ? 'For whoever reads this later.'
                : 'Optional: how it ended, and what carries over.'
            }
          >
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                value={form.note}
                onChange={set('note')}
                maxLength={CLOSING_NOTE_MAX_CHARS}
              />
            )}
          </Field>
        </>
      );
      break;
    case 'milestone':
    case 'editMilestone':
      fields = (
        <>
          <Field label="Name">
            {(id) => (
              <Input
                id={id}
                autoFocus
                value={form.name}
                onChange={set('name')}
                maxLength={200}
                placeholder="Design signed off"
              />
            )}
          </Field>
          <Field label="Due">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={form.dueDate}
                min={today}
                onChange={set('dueDate')}
                onBlur={set('dueDate')}
              />
            )}
          </Field>
        </>
      );
      break;
    case 'deliverable':
    case 'editDeliverable':
      fields = (
        <>
          <Field label="Name">
            {(id) => (
              <Input
                id={id}
                autoFocus
                value={form.name}
                onChange={set('name')}
                maxLength={200}
                placeholder="Welcome emails"
              />
            )}
          </Field>
          <Field label="Who">
            {(id) => (
              <Select id={id} value={form.ownerSubject} onChange={set('ownerSubject')}>
                <option value="">No owner yet</option>
                {ownerOptions(project).map((member) => (
                  <option key={member.subject} value={member.subject}>
                    {member.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Starts">
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  value={form.startDate}
                  onChange={set('startDate')}
                  onBlur={set('startDate')}
                />
              )}
            </Field>
            <Field label="Due">
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  value={form.dueDate}
                  onChange={set('dueDate')}
                  onBlur={set('dueDate')}
                />
              )}
            </Field>
          </div>
          {form.kind === 'editDeliverable' && project.milestones.length > 1 ? (
            <Field label="Milestone">
              {(id) => (
                <Select id={id} value={form.milestoneId} onChange={set('milestoneId')}>
                  {project.milestones.map((milestone) => (
                    <option key={milestone.id} value={milestone.id}>
                      {milestone.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
        </>
      );
      break;
    case 'assign':
      fields = (
        <Field label="Who">
          {(id) => (
            <Select
              id={id}
              autoFocus
              required
              value={form.ownerSubject}
              onChange={set('ownerSubject')}
            >
              <option value="">Choose someone</option>
              {ownerOptions(project).map((member) => (
                <option key={member.subject} value={member.subject}>
                  {member.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      );
      break;
    case 'person': {
      const suggestions = memberSuggestions(state);
      fields = (
        <>
          <div>
            <span className="mb-1 block text-sm font-medium">Who</span>
            {form.chosen ? (
              <div className="flex items-center gap-2 rounded-md border border-gray-300 px-2 py-1.5 text-sm dark:border-gray-700">
                <span className="flex-1 truncate">{personName(form.chosen)}</span>
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'personUnchosen' })}
                  className="text-xs text-gray-500 hover:underline"
                >
                  change
                </button>
              </div>
            ) : (
              <div className="relative">
                <Input
                  autoFocus
                  aria-label="Who"
                  value={form.query}
                  onChange={set('query')}
                  placeholder="Name or email"
                />
                {suggestions.length > 0 ? (
                  <ul className={`${menuClass()} absolute z-10 mt-1 w-full overflow-hidden`}>
                    {suggestions.map((person) => (
                      <li key={person.subject}>
                        <button
                          type="button"
                          onClick={() => dispatch({ type: 'personChosen', person })}
                          className={`${menuItemClass()} block w-full`}
                        >
                          {personName(person)}
                          {person.displayName ? (
                            <span className="ml-1 text-xs text-gray-500">{person.email}</span>
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            )}
          </div>
          <RoleFields
            role={form.role}
            note={form.note}
            roles={roleOptions(project, me, form.chosen?.subject ?? '')}
            onRole={(role) => dispatch({ type: 'roleChanged', role })}
            onNote={set('note')}
          />
        </>
      );
      break;
    }
    case 'editPerson':
      fields = (
        <RoleFields
          role={form.role}
          note={form.note}
          roles={roleOptions(project, me, form.subject)}
          onRole={(role) => dispatch({ type: 'roleChanged', role })}
          onNote={set('note')}
        />
      );
      break;
    case 'removePerson':
      fields = (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {leaving
            ? 'You will no longer see this project. Deliverables that are yours go back to having no owner, and your bots leave with you.'
            : `${form.name} will no longer see this project. Deliverables that are theirs go back to having no owner, and their bots leave with them.`}
        </p>
      );
      break;
    case 'bot': {
      const mine = bringable(state);
      fields = (
        <>
          {state.myBots === null ? (
            <p className="text-sm text-gray-500">Loading your bots…</p>
          ) : mine.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {state.myBots.length === 0
                ? 'You have no bots yet. '
                : 'All of your bots are on this project already. '}
              <Link href="/agents" className="text-blue-600 hover:underline dark:text-blue-400">
                Make one under Bots
              </Link>
            </p>
          ) : (
            <fieldset>
              <legend className="text-sm font-medium">Your bots</legend>
              <ul className="mt-2 space-y-2">
                {mine.map((bot) => (
                  <li key={bot.id}>
                    <label className="flex items-start gap-2.5 text-sm">
                      <input
                        type="radio"
                        name="bot"
                        className="mt-1 h-4 w-4 border-gray-300"
                        checked={form.chosen === bot.id}
                        onChange={() => dispatch({ type: 'botChosen', agentId: bot.id })}
                      />
                      <span className="min-w-0">
                        <span className="block font-medium">{bot.name}</span>
                        {bot.description ? (
                          <span className="block text-xs text-gray-500 dark:text-gray-400">
                            {bot.description}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
          {mine.length > 0 ? (
            <Field label="What is it here for? (optional)">
              {(id) => (
                <Input
                  id={id}
                  value={form.focus}
                  onChange={set('focus')}
                  maxLength={200}
                  placeholder="Drafting emails and web copy"
                />
              )}
            </Field>
          ) : null}
        </>
      );
      break;
    }
    case 'milestoneColour':
      fields = (
        <div role="radiogroup" aria-label="Colour" className="flex flex-wrap items-center gap-2">
          {MILESTONE_COLOURS.map((name, colour) => (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={form.color === colour}
              aria-label={name}
              title={name}
              onClick={() => dispatch({ type: 'colourPicked', color: colour })}
              className={`h-8 w-8 rounded-md ${phaseBgClass(colour)} ${form.color === colour ? 'ring-2 ring-gray-900 ring-offset-2 ring-offset-white dark:ring-gray-100 dark:ring-offset-gray-900' : ''}`}
            />
          ))}
          <button
            type="button"
            role="radio"
            aria-checked={form.color === null}
            onClick={() => dispatch({ type: 'colourPicked', color: null })}
            className={choiceChip(form.color === null)}
          >
            Default
          </button>
        </div>
      );
      break;
    case 'removeBot':
      fields = (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {form.name} stops working on this project’s deliverables. What it already did stays where
          it is.
        </p>
      );
      break;
    case 'sponsors':
      fields = (
        <>
          <fieldset>
            <legend className="text-sm font-medium">Who says yes to the charter</legend>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              People on the project. They approve the charter and any change to it.
            </p>
            <ul className="mt-2 space-y-1.5">
              {project.members.map((member) => (
                <li key={member.subject}>
                  <label className="flex items-center gap-2.5 text-sm">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded-sm border-gray-300"
                      checked={form.chosen.includes(member.subject)}
                      onChange={() => dispatch({ type: 'sponsorToggled', subject: member.subject })}
                    />
                    <span>{member.name}</span>
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                      {ROLE_LABEL[member.role]}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          {form.chosen.length > 1 ? (
            <Field label="The charter is approved when">
              {(id) => (
                <Select
                  id={id}
                  value={form.rule}
                  onChange={(event) => {
                    if (isApprovalRule(event.target.value))
                      dispatch({ type: 'ruleChanged', rule: event.target.value });
                  }}
                >
                  {APPROVAL_RULES.map((rule) => (
                    <option key={rule} value={rule}>
                      {APPROVAL_RULE_LABEL[rule]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
        </>
      );
      break;
    case 'overrideCharter':
      fields = (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          The charter takes effect now, and the history says you approved it on the sponsors’
          behalf.
        </p>
      );
      break;
    case 'charter':
      fields = (
        <>
          {form.changes ? (
            <Field label="What this changes">
              {(id) => (
                <Input
                  id={id}
                  autoFocus
                  value={form.summary}
                  onChange={set('summary')}
                  maxLength={CHARTER_LINE_MAX_CHARS}
                  placeholder="Scope narrowed: billing taken out"
                />
              )}
            </Field>
          ) : null}
          <Field label={CHARTER_WHY_LABEL}>
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                autoFocus={!form.changes}
                value={form.why}
                onChange={set('why')}
                maxLength={CHARTER_WHY_MAX_CHARS}
              />
            )}
          </Field>
          {CHARTER_LISTS.map((list) => (
            <Field key={list.key} label={list.label} hint={`${list.hint} One a line.`}>
              {(id) => (
                <Textarea id={id} rows={3} value={form[list.key]} onChange={set(list.key)} />
              )}
            </Field>
          ))}
        </>
      );
      break;
    case 'withdrawCharter':
      fields = (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          The draft goes for everyone. The charter in force, if there is one, stays as it is.
        </p>
      );
      break;
    case 'returnCharter':
    case 'sendBack':
      fields = (
        <Field
          label={form.kind === 'sendBack' ? 'What is missing' : 'What should change'}
          hint={
            form.kind === 'sendBack'
              ? 'Its owner sees this and can hand it in again.'
              : 'Whoever wrote it sees this and can send it again.'
          }
        >
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              autoFocus
              value={form.note}
              onChange={set('note')}
              maxLength={500}
            />
          )}
        </Field>
      );
      break;
    case 'blocked':
      fields = (
        <Field label="What is in the way?">
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              autoFocus
              value={form.reason}
              onChange={set('reason')}
              maxLength={500}
            />
          )}
        </Field>
      );
      break;
    case 'doneWhen':
      fields = (
        <Field label="This is done when" hint="One a line.">
          {(id) => (
            <Textarea id={id} rows={5} autoFocus value={form.lines} onChange={set('lines')} />
          )}
        </Field>
      );
      break;
  }

  return (
    <Modal
      title={leaving ? 'Leave this project?' : TITLE[form.kind]}
      subtitle={
        form.kind === 'editPerson' ||
        form.kind === 'removeBot' ||
        form.kind === 'milestoneColour' ||
        form.kind === 'sendBack' ||
        form.kind === 'assign' ||
        form.kind === 'blocked' ||
        form.kind === 'doneWhen'
          ? form.name
          : undefined
      }
      size={
        danger || form.kind === 'milestoneColour' || form.kind === 'assign'
          ? 'sm'
          : form.kind === 'charter'
            ? 'lg'
            : 'md'
      }
      onClose={close}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void act(formCall(state));
        }}
        className="space-y-4"
      >
        {fields}
        <DialogFooter
          more={
            form.kind === 'project' ? (
              <DetailsMore
                close={closingOffers(project).close}
                remove={offers(project).people}
                dispatch={dispatch}
              />
            ) : form.kind === 'editMilestone' ? (
              <MoreMenu label="More for this milestone">
                <MenuItem
                  className={DELETE}
                  disabled={busy}
                  onClick={() => void act(to.removeMilestone(form.id))}
                >
                  Delete this milestone and its deliverables
                </MenuItem>
              </MoreMenu>
            ) : form.kind === 'editDeliverable' ? (
              <MoreMenu label="More for this deliverable">
                <MenuItem
                  className={DELETE}
                  disabled={busy}
                  onClick={() => void act(to.removeDeliverable(form.id))}
                >
                  Delete this deliverable
                </MenuItem>
              </MoreMenu>
            ) : undefined
          }
          busy={busy}
          error={state.error}
          label={leaving ? 'Leave' : SAVE[form.kind]}
          danger={danger}
          onCancel={close}
        />
      </form>
    </Modal>
  );
}

/** What else is done to a project from its details: closing it, and deleting it after a yes. */
function DetailsMore({
  close,
  remove,
  dispatch,
}: Pick<TabProps, 'dispatch'> & { close: boolean; remove: boolean }) {
  if (!close && !remove) return null;
  return (
    <MoreMenu label="More for this project">
      {close ? (
        <MenuItem
          onClick={() =>
            dispatch({ type: 'opened', form: { kind: 'close', as: 'completed', note: '' } })
          }
        >
          Close project
        </MenuItem>
      ) : null}
      {remove ? (
        <MenuItem
          className={DELETE}
          onClick={() => dispatch({ type: 'opened', form: { kind: 'deleteProject' } })}
        >
          Delete this project
        </MenuItem>
      ) : null}
    </MoreMenu>
  );
}

/** The menu of rarer things at the start of a dialog's footer. */
function MoreMenu({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const shut = useCallback(() => setOpen(false), []);
  useMenu(open, root, shut);
  return (
    <div ref={root} className="relative w-max">
      <IconButton
        label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon path={ICONS.moreHorizontal} className="h-5 w-5" />
      </IconButton>
      {open ? (
        <div
          role="menu"
          aria-label={label}
          className={`${menuClass()} absolute bottom-full left-0 z-20 mb-1 flex w-max flex-col p-1`}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

function RoleFields({
  role,
  note,
  roles,
  onRole,
  onNote,
}: {
  role: ProjectRole;
  note: string;
  roles: ProjectRole[];
  onRole: (role: ProjectRole) => void;
  onNote: (event: { target: { value: string } }) => void;
}) {
  return (
    <>
      <Field label="Role" hint={ROLE_PURPOSE[role]}>
        {(id) => (
          <Select
            id={id}
            value={role}
            onChange={(event) => {
              if (isProjectRole(event.target.value)) onRole(event.target.value);
            }}
          >
            {roles.map((option) => (
              <option key={option} value={option}>
                {ROLE_LABEL[option]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="What they are there for (optional)">
        {(id) => (
          <Input
            id={id}
            value={note}
            onChange={onNote}
            maxLength={120}
            placeholder="Design and content"
          />
        )}
      </Field>
    </>
  );
}
