'use client';

/**
 * A project's People: one table of who is on it, with their role and
 * what they are there for, ordered by its headings and narrowed by role
 * (people-tab.model.ts). The project manager adds people, changes roles
 * and takes people off; anyone else may leave.
 */

import { useReducer } from 'react';
import PersonFace from '@/components/person-face';
import { Icon, ICONS } from '@/components/icons';
import {
  Badge,
  Button,
  Card,
  IconButton,
  MultiSelect,
  Notice,
  Switch,
  insetClass,
} from '@renkei/ui';
import { ORG_WIDE, ORG_WIDE_HINT, type MemberView } from '@/lib/projects/plan';
import { ROLE_LABEL } from '@/lib/projects/roles';
import {
  calls,
  leadOffers,
  mayBringBot,
  mayRemoveBot,
  memberOffers,
  offers,
} from './project-screen.model';
import {
  initPeople,
  PEOPLE_COLUMNS,
  peopleReducer,
  peopleRows,
  roleFilterOptions,
  sortOf,
} from './people-tab.model';
import InvitesPanel from './invites-panel';
import type { TabProps } from './project-screen';

export default function PeopleTab({ state, dispatch, act }: TabProps) {
  const { project } = state;
  const [people, show] = useReducer(peopleReducer, undefined, initPeople);
  const lead = leadOffers(project, state.me);
  const may = offers(project);
  const nameOf = (subject: string) =>
    project.members.find((member) => member.subject === subject)?.name ?? 'someone';

  return (
    <div className="space-y-4">
      {state.notice ? <Notice tone="success">{state.notice}</Notice> : null}
      <Card
        padding="lg"
        role="region"
        aria-label="People"
        title="People"
        actions={
          may.people ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                dispatch({
                  type: 'opened',
                  form: {
                    kind: 'person',
                    chosen: null,
                    role: 'contributor',
                    note: '',
                  },
                })
              }
            >
              Add a person
            </Button>
          ) : null
        }
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <MultiSelect
            label="Roles"
            options={roleFilterOptions(project.members)}
            chosen={people.roles}
            onChange={(roles) => show({ type: 'rolesChosen', roles })}
            placeholder="All roles"
            addHint="Add a role"
            className="min-w-0 flex-1 sm:max-w-sm"
          />
          {may.people ? (
            <label className="flex items-center gap-2 text-sm" title={ORG_WIDE_HINT}>
              <Switch
                label={ORG_WIDE}
                checked={project.isPublic}
                disabled={state.busy}
                onChange={(on) => void act(calls(project.id).setPublic(on))}
              />
              <span className="font-medium">{ORG_WIDE}</span>
            </label>
          ) : null}
        </div>
        <ul aria-label="People" className="space-y-2 text-sm sm:hidden">
          {peopleRows(project.members, people).map((member) => (
            <MemberCard key={member.subject} member={member} state={state} dispatch={dispatch} />
          ))}
        </ul>
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full table-auto border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-xs text-gray-500 dark:border-gray-800">
                {PEOPLE_COLUMNS.map(({ column, label }) => (
                  <th
                    key={column}
                    scope="col"
                    aria-sort={sortOf(people, column)}
                    className="py-2 pr-3 font-medium"
                  >
                    <button
                      type="button"
                      onClick={() => show({ type: 'headerPressed', column })}
                      className="inline-flex items-center gap-1 hover:underline"
                    >
                      {label}
                      <span aria-hidden="true" className="w-2 text-gray-400">
                        {people.sortColumn === column ? (people.descending ? '↓' : '↑') : ''}
                      </span>
                    </button>
                  </th>
                ))}
                <th scope="col">
                  <span className="sr-only">Change</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
              {peopleRows(project.members, people).map((member) => (
                <MemberRow key={member.subject} member={member} state={state} dispatch={dispatch} />
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {may.people ? <InvitesPanel projectId={project.id} /> : null}

      <Card
        padding="lg"
        role="region"
        aria-label="Bots"
        title="Bots"
        actions={
          mayBringBot(project, state.me) ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                dispatch({ type: 'opened', form: { kind: 'bot', chosen: '', focus: '' } })
              }
            >
              Bring in a bot
            </Button>
          ) : null
        }
      >
        {lead.offered ? (
          <label className="mt-3 flex items-center gap-3 text-sm">
            <Switch
              label="My bots take the lead"
              checked={lead.on}
              disabled={state.busy}
              onChange={() => void act(calls(project.id).botsLead(!lead.on))}
            />
            <span>
              <span className="block font-medium">My bots take the lead</span>
            </span>
          </label>
        ) : null}
        {project.bots.length === 0 ? (
          <p className="text-sm text-gray-500">No bots yet.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {project.bots.map((bot) => (
              <li key={bot.agentId} className="flex items-center gap-3 text-sm">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                  <Icon path={ICONS.agent} className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{bot.name}</span>
                  <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
                    {[
                      bot.broughtBy === state.me ? 'Yours' : `Works for ${nameOf(bot.broughtBy)}`,
                      bot.enabled ? (bot.focus ?? bot.description) : 'Switched off',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                {mayRemoveBot(project, state.me, bot) ? (
                  <Button
                    variant="quiet"
                    size="sm"
                    aria-label={`Take ${bot.name} off the project`}
                    onClick={() =>
                      dispatch({
                        type: 'opened',
                        form: { kind: 'removeBot', agentId: bot.agentId, name: bot.name },
                      })
                    }
                  >
                    Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

type MemberProps = Pick<TabProps, 'state' | 'dispatch'> & { member: MemberView };

function MemberRow({ member, state, dispatch }: MemberProps) {
  const { me } = state;
  return (
    <tr>
      <td className="w-full max-w-0 py-2.5 pr-3">
        <span className="flex min-w-0 items-center gap-3">
          <PersonFace subject={member.subject} name={member.name} />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 font-medium">
              <span className="truncate">{member.name}</span>
              {member.inactive ? <Badge size="sm">Inactive</Badge> : null}
            </span>
            {member.subject === me ? (
              <span className="block text-xs text-gray-500 dark:text-gray-400">You</span>
            ) : null}
          </span>
        </span>
      </td>
      <td className="py-2.5 pr-3 whitespace-nowrap">{ROLE_LABEL[member.role]}</td>
      <td className="py-2.5 pr-3 text-gray-600 dark:text-gray-400">{member.note}</td>
      <td className="py-2.5 text-right whitespace-nowrap">
        <MemberActions member={member} state={state} dispatch={dispatch} />
      </td>
    </tr>
  );
}

/** A person as a card, where the screen is too narrow for a table's row. */
function MemberCard({ member, state, dispatch }: MemberProps) {
  return (
    <li className={`flex items-center gap-3 p-3 ${insetClass()}`}>
      <PersonFace subject={member.subject} name={member.name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">
          {member.name}
          {member.subject === state.me ? (
            <span className="font-normal text-gray-500 dark:text-gray-400"> · You</span>
          ) : null}
          {member.inactive ? <span className="font-normal text-gray-500"> · Inactive</span> : null}
        </span>
        <span className="block text-gray-600 dark:text-gray-400">{ROLE_LABEL[member.role]}</span>
        {member.note ? (
          <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
            {member.note}
          </span>
        ) : null}
      </span>
      <span className="shrink-0 whitespace-nowrap">
        <MemberActions member={member} state={state} dispatch={dispatch} />
      </span>
    </li>
  );
}

/** What may be done to a person on the project: their role changed, and they taken off or leaving. */
function MemberActions({ member, state, dispatch }: MemberProps) {
  const may = memberOffers(state.project, state.me, member);
  return (
    <>
      {may.change ? (
        <IconButton
          size="sm"
          label={`Change ${member.name}'s role`}
          onClick={() =>
            dispatch({
              type: 'opened',
              form: {
                kind: 'editPerson',
                subject: member.subject,
                name: member.name,
                role: member.role,
                note: member.note ?? '',
              },
            })
          }
        >
          <Icon path={ICONS.pencil} className="h-4 w-4" />
        </IconButton>
      ) : null}
      {may.remove === 'Leave' ? (
        <Button
          variant="quiet"
          size="sm"
          aria-label="Leave the project"
          onClick={() =>
            dispatch({
              type: 'opened',
              form: { kind: 'removePerson', subject: member.subject, name: member.name },
            })
          }
        >
          Leave
        </Button>
      ) : may.remove ? (
        <IconButton
          size="sm"
          label={`Remove ${member.name}`}
          onClick={() =>
            dispatch({
              type: 'opened',
              form: { kind: 'removePerson', subject: member.subject, name: member.name },
            })
          }
        >
          <Icon path={ICONS.trash} className="h-4 w-4" />
        </IconButton>
      ) : null}
    </>
  );
}
