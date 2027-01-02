import { notFound, redirect } from 'next/navigation';
import { getDataStore } from '@renkei/db';
import { requirePermissions } from '@/lib/access';
import { roleConnectors } from '@/lib/connectors/audience-admin';
import { isUuid } from '@/lib/uuid';
import RoleConnectors from './role-connectors';
import RoleHeader from './role-header';
import RoleLimits from './role-limits';
import RoleMembers, { type Member } from './role-members';

export const dynamic = 'force-dynamic';

/**
 * Organization › Roles › one role: what it may do, which connectors it
 * is offered, how many tokens its holders may spend, and who holds it. Its address is its id, so a rename moves
 * nothing.
 */
export default async function RolePage({ params }: { params: Promise<{ roleId: string }> }) {
  const { roleId } = await params;
  const session = await requirePermissions(['organization.manage']);
  if (!session) redirect('/admin');
  if (!isUuid(roleId)) notFound();
  const store = getDataStore();
  const [role, people, identities, connectors] = await Promise.all([
    store.roles.get(roleId),
    store.roles.listPeople(),
    store.identities.list(),
    roleConnectors(),
  ]);
  if (!role) notFound();

  const known = new Map(identities.map((identity) => [identity.subject, identity]));
  const members = new Map<string, Member>();
  for (const row of people) {
    if (row.roleId !== roleId) continue;
    const identity = known.get(row.subject);
    const member = members.get(row.subject) ?? {
      subject: row.subject,
      name: identity?.displayName || identity?.email || row.subject,
      email: identity?.email ?? null,
      given: false,
      fromProvider: false,
    };
    if (row.fromIdp) member.fromProvider = true;
    else member.given = true;
    members.set(row.subject, member);
  }
  const listed = [...members.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.subject.localeCompare(b.subject)
  );
  const { id, name, permissions, builtin } = role;

  return (
    <div className="max-w-3xl space-y-4">
      <RoleHeader role={{ id, name, permissions, builtin, holders: listed.length }} />
      {connectors && <RoleConnectors roleId={id} connectors={connectors} />}
      <RoleLimits
        roleId={id}
        limits={{ weekly: role.tokenLimitWeekly, monthly: role.tokenLimitMonthly }}
      />
      <RoleMembers
        roleId={id}
        members={listed}
        me={session.subject}
        people={identities.map(({ subject, email, displayName }) => ({
          subject,
          email,
          displayName,
        }))}
      />
    </div>
  );
}
