'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Badge, Button, cardClass } from '@renkei/ui';
import { PERMISSION_CHECKLIST } from '@/lib/permissions';
import { RoleDialog, useRoles } from '../roles';
import { canRemove, canSave, holdsEverything, type ListedRole } from '../roles.model';

/**
 * A role's name and what it may do, with the dialog both are changed in:
 * the one the Roles list makes a role with. Removing the role goes back
 * to the list.
 */
export default function RoleHeader({ role: initial }: { role: ListedRole }) {
  const router = useRouter();
  const { state, dispatch, send } = useRoles([initial], {
    saved: () => router.refresh(),
    removed: () => router.push('/admin/roles'),
  });
  const role = state.roles[0] ?? initial;
  const everything = holdsEverything(role);
  const held = PERMISSION_CHECKLIST.map((group) => ({
    group: group.group,
    permissions: group.permissions.filter(({ id }) => role.permissions.includes(id)),
  })).filter((group) => group.permissions.length > 0);

  return (
    <>
      <Link
        href="/admin/roles"
        className="text-sm text-blue-600 hover:underline dark:text-blue-400"
      >
        ← Roles
      </Link>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="truncate text-xl font-bold">{role.name}</h1>
          {role.builtin && <Badge tone="neutral">Built in</Badge>}
        </div>
        {!everything && (
          <Button variant="secondary" onClick={() => dispatch({ type: 'opened', id: role.id })}>
            Edit
          </Button>
        )}
      </div>
      <section aria-labelledby="role-permissions" className={cardClass()}>
        <h2 id="role-permissions" className="mb-2 font-semibold">
          Permissions
        </h2>
        {everything ? (
          <p className="text-sm">Everything</p>
        ) : held.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-400">Nothing</p>
        ) : (
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            {held.map(({ group, permissions }) => (
              <div key={group}>
                <dt className="font-medium">{group}</dt>
                <dd className="mt-1 flex flex-wrap gap-1.5">
                  {permissions.map(({ id, label }) => (
                    <Badge key={id} tone="blue">
                      {label}
                    </Badge>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>
      {state.draft && (
        <RoleDialog
          draft={state.draft}
          savable={canSave(state)}
          removable={canRemove(state)}
          dispatch={dispatch}
          onSave={(draft) => void send('PUT', draft)}
          onRemove={(draft) => void send('DELETE', draft)}
        />
      )}
    </>
  );
}
