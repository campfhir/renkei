import { redirect } from 'next/navigation';
import { getDataStore } from '@renkei/db';
import { requirePermissions } from '@/lib/access';
import Roles from './roles';

export const dynamic = 'force-dynamic';

/**
 * Organization › Roles: what each role may do. A person gets a role on
 * Access, and with it the permissions ticked here.
 */
export default async function RolesPage() {
  const session = await requirePermissions(['organization.people']);
  if (!session) redirect('/admin');
  const store = getDataStore().roles;
  const [roles, people] = await Promise.all([store.list(), store.listPeople()]);
  return (
    <div className="max-w-3xl">
      <Roles
        initial={roles.map(({ id, name, permissions, builtin }) => ({
          id,
          name,
          permissions,
          builtin,
          holders: new Set(people.filter((row) => row.roleId === id).map((row) => row.subject))
            .size,
        }))}
      />
    </div>
  );
}
