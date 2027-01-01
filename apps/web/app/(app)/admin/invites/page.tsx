import { redirect } from 'next/navigation';
import { getDataStore } from '@renkei/db';
import { Badge, buttonClass, cardClass } from '@renkei/ui';
import { requirePermissions } from '@/lib/access';
import { inviteView } from '@/lib/invites/invites';
import { ROLE_LABEL } from '@/lib/projects/roles';

export const dynamic = 'force-dynamic';

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/**
 * Organization › Invites: every project's open invites, which an
 * administrator may end whether or not they are on the project.
 */
export default async function InvitesPage() {
  const session = await requirePermissions(['organization.manage']);
  if (!session) redirect('/admin');
  const store = getDataStore();
  const now = new Date();
  const open = await store.projectInvites.listOpen();
  const inviters = await store.identities.listBySubjects([
    ...new Set(open.map((invite) => invite.invitedBy)),
  ]);
  const nameOf = (subject: string) => {
    const person = inviters.find((identity) => identity.subject === subject);
    return person?.displayName ?? person?.email ?? subject;
  };

  return (
    <div className="max-w-3xl">
      <h1 className="mb-4 text-xl font-bold">Invites</h1>
      {open.length === 0 ? (
        <p className="text-sm text-gray-500">No open invites.</p>
      ) : (
        <ul className="space-y-2">
          {open.map((record) => {
            const invite = inviteView(record, now);
            return (
              <li
                key={invite.id}
                className={`${cardClass()} flex items-center justify-between gap-3 text-sm`}
                data-testid={`invite-${invite.email}`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{invite.email}</span>
                    <Badge tone="blue">{ROLE_LABEL[invite.role]}</Badge>
                    {invite.expired && <Badge tone="amber">Expired</Badge>}
                  </div>
                  <p className="mt-1 truncate text-gray-600 dark:text-gray-400">
                    {record.projectName} · by {nameOf(record.invitedBy)}
                    {invite.expired ? '' : ` · expires ${day(invite.expiresAt)}`}
                  </p>
                </div>
                <form method="post" action={`/api/admin/invites/${invite.id}/revoke`}>
                  <button type="submit" className={buttonClass('danger', 'sm')}>
                    Revoke
                  </button>
                </form>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
