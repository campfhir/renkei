'use client';

/**
 * What each role on a project can do, for reference: a quiet press on
 * the Projects page that opens the table in a dialog.
 */

import { useState } from 'react';
import { Button } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import Modal from '@/components/modal';
import { PROJECT_ROLES, ROLE_LABEL, type ProjectRole } from '@/lib/projects/roles';

/** What each role may do, as the table says it. */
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

export default function RolesReference() {
  const [open, setOpen] = useState(false);
  const anchor = useCoachAnchor('projects-roles');
  return (
    <>
      <Button variant="quiet" onClick={() => setOpen(true)} {...anchor}>
        Roles
      </Button>
      {open ? (
        <Modal title="What each role can do" size="lg" onClose={() => setOpen(false)}>
          <div className="max-h-[70vh] overflow-y-auto">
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
          </div>
        </Modal>
      ) : null}
    </>
  );
}
