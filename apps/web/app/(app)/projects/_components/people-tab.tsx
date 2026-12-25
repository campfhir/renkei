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
import { Button, Card, IconButton, MultiSelect, Switch } from '@renkei/ui';
import type { MemberView } from '@/lib/projects/plan';
import { PROJECT_ROLES, ROLE_LABEL, type ProjectRole } from '@/lib/projects/roles';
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
import type { TabProps } from './project-screen';

/** What each role may do, as the table at the foot of the page says it. */
const ABILITIES: { label: string; roles: readonly ProjectRole[] }[] = [
  { label: 'See the plan and who is on it', roles: PROJECT_ROLES },
  { label: 'Ask the assistant, and raise a question or request', roles: PROJECT_ROLES },
  {
    label: 'Read risks, the charter and files',
    roles: ['stakeholder', 'contributor', 'product_owner', 'manager'],
  },
  {
    label: 'Vote on decisions',
    roles: ['stakeholder', 'contributor', 'product_owner', 'manager'],
  },
  {
    label: 'Keep their own deliverables up to date',
    roles: ['contributor', 'product_owner', 'manager'],
  },
  { label: 'Take a deliverable nobody has', roles: ['contributor', 'product_owner', 'manager'] },
  { label: 'Bring in bots to do their work', roles: ['contributor', 'product_owner', 'manager'] },
  { label: 'Change milestones, dates and who has what', roles: ['product_owner', 'manager'] },
  { label: 'Add people and change roles', roles: ['manager'] },
];

const COLUMNS: ProjectRole[] = [
  'follower',
  'stakeholder',
  'contributor',
  'product_owner',
  'manager',
];

/** The roles that can do something, in words: the table as a narrow screen reads it. */
const whoCan = (roles: readonly ProjectRole[]): string =>
  COLUMNS.every((role) => roles.includes(role))
    ? 'Everyone'
    : COLUMNS.filter((role) => roles.includes(role))
        .map((role) => ROLE_LABEL[role])
        .reverse()
        .join(', ');

export default function PeopleTab({ state, dispatch, act }: TabProps) {
  const { project } = state;
  const [people, show] = useReducer(peopleReducer, undefined, initPeople);
  const lead = leadOffers(project, state.me);
  const may = offers(project);
  const nameOf = (subject: string) =>
    project.members.find((member) => member.subject === subject)?.name ?? 'someone';

  return (
    <div className="space-y-4">
      <Card
        padding="lg"
        role="region"
        aria-label="People"
        title="People"
        actions={
          may.people ? (
            <div className="flex flex-wrap items-center justify-end gap-3">
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  label="Public"
                  checked={project.isPublic}
                  disabled={state.busy}
                  onChange={(on) => void act(calls(project.id).setPublic(on))}
                />
                <span className="font-medium">Public</span>
              </label>
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  dispatch({
                    type: 'opened',
                    form: {
                      kind: 'person',
                      query: '',
                      chosen: null,
                      role: 'contributor',
                      note: '',
                    },
                  })
                }
              >
                Add a person
              </Button>
            </div>
          ) : null
        }
      >
        <MultiSelect
          label="Roles"
          options={roleFilterOptions(project.members)}
          chosen={people.roles}
          onChange={(roles) => show({ type: 'rolesChosen', roles })}
          placeholder="All roles"
          addHint="Add a role"
          className="mb-3 max-w-sm"
        />
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-xs text-gray-500 dark:border-gray-800">
                {PEOPLE_COLUMNS.map(({ column, label }) => (
                  <th
                    key={column}
                    scope="col"
                    aria-sort={sortOf(people, column)}
                    className={`py-2 pr-3 font-medium ${column === 'note' ? 'hidden sm:table-cell' : ''}`}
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

      <Card padding="lg" title="What each role can do">
        <ul className="divide-y divide-gray-200 text-sm sm:hidden dark:divide-gray-800">
          {ABILITIES.map((ability) => (
            <li key={ability.label} className="py-2.5">
              <p className="font-medium">{ability.label}</p>
              <p className="text-gray-600 dark:text-gray-400">{whoCan(ability.roles)}</p>
            </li>
          ))}
        </ul>
        <div className="hidden sm:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-xs text-gray-500 dark:border-gray-800">
                <th className="py-2 text-left font-medium">
                  <span className="sr-only">What</span>
                </th>
                {COLUMNS.map((role) => (
                  <th key={role} className="px-2 py-2 text-center font-medium">
                    {ROLE_LABEL[role]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
              {ABILITIES.map((ability) => (
                <tr key={ability.label}>
                  <th scope="row" className="py-2.5 pr-3 text-left font-medium">
                    {ability.label}
                  </th>
                  {COLUMNS.map((role) => (
                    <td key={role} className="px-2 py-2.5 text-center">
                      {ability.roles.includes(role) ? (
                        <>
                          <Icon path={ICONS.check} className="mx-auto h-4 w-4 text-green-600" />
                          <span className="sr-only">Yes</span>
                        </>
                      ) : (
                        <>
                          <span aria-hidden="true" className="text-gray-400">
                            –
                          </span>
                          <span className="sr-only">No</span>
                        </>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function MemberRow({
  member,
  state,
  dispatch,
}: Pick<TabProps, 'state' | 'dispatch'> & { member: MemberView }) {
  const { project, me } = state;
  const may = memberOffers(project, me, member);
  return (
    <tr>
      <td className="py-2.5 pr-3">
        <span className="flex items-center gap-3">
          <PersonFace subject={member.subject} name={member.name} />
          <span className="min-w-0">
            <span className="block truncate font-medium">{member.name}</span>
            {member.subject === me ? (
              <span className="block text-xs text-gray-500 dark:text-gray-400">You</span>
            ) : null}
            {member.note ? (
              <span className="block truncate text-xs text-gray-500 sm:hidden dark:text-gray-400">
                {member.note}
              </span>
            ) : null}
          </span>
        </span>
      </td>
      <td className="py-2.5 pr-3 whitespace-nowrap">{ROLE_LABEL[member.role]}</td>
      <td className="hidden py-2.5 pr-3 text-gray-600 sm:table-cell dark:text-gray-400">
        {member.note}
      </td>
      <td className="py-2.5 text-right whitespace-nowrap">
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
        {may.remove ? (
          <Button
            variant="quiet"
            size="sm"
            aria-label={may.remove === 'Leave' ? 'Leave the project' : `Remove ${member.name}`}
            onClick={() =>
              dispatch({
                type: 'opened',
                form: { kind: 'removePerson', subject: member.subject, name: member.name },
              })
            }
          >
            {may.remove}
          </Button>
        ) : null}
      </td>
    </tr>
  );
}
