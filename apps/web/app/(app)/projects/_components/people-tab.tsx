'use client';

/**
 * A project's People: who is on it, role by role, with what each role is
 * for. The project manager adds people, changes roles and takes people
 * off; anyone else may leave.
 */

import PersonFace from '@/components/person-face';
import { Icon, ICONS } from '@/components/icons';
import { Button, Card, IconButton, Switch } from '@renkei/ui';
import type { MemberView } from '@/lib/projects/plan';
import { PROJECT_ROLES, ROLE_LABEL, type ProjectRole } from '@/lib/projects/roles';
import {
  calls,
  leadOffers,
  mayBringBot,
  mayRemoveBot,
  memberOffers,
  membersByRole,
  offers,
} from './project-screen.model';
import type { TabProps } from './project-screen';

const HEADING: Record<ProjectRole, string> = {
  manager: 'Project manager',
  product_owner: 'Product owner',
  contributor: 'Contributors',
  stakeholder: 'Stakeholders',
  follower: 'Followers',
};

const ADD: Record<ProjectRole, string> = {
  manager: 'Add a project manager',
  product_owner: 'Add a product owner',
  contributor: 'Add a person',
  stakeholder: 'Invite a stakeholder',
  follower: 'Add a follower',
};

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
  const lead = leadOffers(project, state.me);
  const may = offers(project);
  const nameOf = (subject: string) =>
    project.members.find((member) => member.subject === subject)?.name ?? 'someone';

  return (
    <div className="space-y-4">
      {membersByRole(project).map(({ role, members }) => (
        <Card
          key={role}
          padding="lg"
          role="region"
          aria-label={HEADING[role]}
          title={HEADING[role]}
          actions={
            may.people ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  dispatch({
                    type: 'opened',
                    form: { kind: 'person', query: '', chosen: null, role, note: '' },
                  })
                }
              >
                {ADD[role]}
              </Button>
            ) : null
          }
        >
          {role === 'follower' && may.people ? (
            <label className="mb-3 flex items-center gap-3 text-sm">
              <Switch
                label="Public"
                checked={project.isPublic}
                disabled={state.busy}
                onChange={(on) => void act(calls(project.id).setPublic(on))}
              />
              <span className="font-medium">Public</span>
            </label>
          ) : null}
          {members.length === 0 ? (
            <p className="text-sm text-gray-500">Nobody yet.</p>
          ) : (
            <ul className="space-y-3">
              {members.map((member) => (
                <MemberRow key={member.subject} member={member} state={state} dispatch={dispatch} />
              ))}
            </ul>
          )}
        </Card>
      ))}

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
    <li className="flex items-center gap-3 text-sm">
      <PersonFace subject={member.subject} name={member.name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{member.name}</span>
        <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
          {[member.subject === me ? 'You' : null, member.note].filter(Boolean).join(' · ')}
        </span>
      </span>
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
    </li>
  );
}
