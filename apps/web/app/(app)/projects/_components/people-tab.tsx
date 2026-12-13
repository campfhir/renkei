'use client';

/**
 * A project's People: who is on it, role by role, with what each role is
 * for. The project manager adds people, changes roles and takes people
 * off; anyone else may leave.
 */

import PersonFace from '@/components/person-face';
import { Icon, ICONS } from '@/components/icons';
import { Button, Card, IconButton } from '@renkei/ui';
import type { MemberView } from '@/lib/projects/plan';
import { PROJECT_ROLES, ROLE_LABEL, ROLE_PURPOSE, type ProjectRole } from '@/lib/projects/roles';
import { memberOffers, membersByRole, offers } from './project-screen.model';
import type { TabProps } from './project-screen';

const HEADING: Record<ProjectRole, string> = {
  manager: 'Project manager',
  product_owner: 'Product owner',
  contributor: 'Contributors',
  stakeholder: 'Stakeholders',
};

const ADD: Record<ProjectRole, string> = {
  manager: 'Add a project manager',
  product_owner: 'Add a product owner',
  contributor: 'Add a person',
  stakeholder: 'Invite a stakeholder',
};

/** What each role may do, as the table at the foot of the page says it. */
const ABILITIES: { label: string; roles: readonly ProjectRole[] }[] = [
  { label: 'See the plan and who is on it', roles: PROJECT_ROLES },
  {
    label: 'Keep their own deliverables up to date',
    roles: ['contributor', 'product_owner', 'manager'],
  },
  { label: 'Take a deliverable nobody has', roles: ['contributor', 'product_owner', 'manager'] },
  { label: 'Change milestones, dates and who has what', roles: ['product_owner', 'manager'] },
  { label: 'Add people and change roles', roles: ['manager'] },
];

const COLUMNS: ProjectRole[] = ['stakeholder', 'contributor', 'product_owner', 'manager'];

export default function PeopleTab({ state, dispatch }: TabProps) {
  const { project } = state;
  const may = offers(project);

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
          <p className="-mt-2 text-sm text-gray-600 dark:text-gray-400">{ROLE_PURPOSE[role]}</p>
          {members.length === 0 ? (
            <p className="mt-3 text-sm text-gray-500">Nobody yet.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {members.map((member) => (
                <MemberRow key={member.subject} member={member} state={state} dispatch={dispatch} />
              ))}
            </ul>
          )}
        </Card>
      ))}

      <Card padding="lg" title="What each role can do">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm">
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
