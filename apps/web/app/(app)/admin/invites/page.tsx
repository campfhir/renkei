import { redirect } from 'next/navigation';
import { requirePermissions } from '@/lib/access';
import InvitesPanel from '../../projects/_components/invites-panel';

export const dynamic = 'force-dynamic';

/**
 * Organization › Invites: every project's open invites, and where one is
 * made: the address, the project, the role on it, and the organization's
 * roles the person will hold.
 */
export default async function InvitesPage() {
  const session = await requirePermissions(['organization.invite']);
  if (!session) redirect('/admin');
  return (
    <div className="max-w-3xl">
      <h1 className="mb-4 text-xl font-bold">Invites</h1>
      <InvitesPanel />
    </div>
  );
}
