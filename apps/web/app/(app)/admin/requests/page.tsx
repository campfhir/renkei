import { redirect } from 'next/navigation';
import { getDataStore } from '@renkei/db';
import { requirePermissions } from '@/lib/access';
import { openAccessRequests } from '@/lib/access-requests';
import Requests from './requests';

export const dynamic = 'force-dynamic';

/**
 * Organization › Requests: what the people who run projects and spaces
 * have asked for someone to be allowed there, waiting for an answer.
 */
export default async function RequestsPage() {
  const session = await requirePermissions(['organization.people']);
  if (!session) redirect('/admin');
  const [requests, roles] = await Promise.all([openAccessRequests(), getDataStore().roles.list()]);
  return (
    <div className="max-w-3xl">
      <h1 className="mb-4 text-xl font-bold">Requests</h1>
      <Requests
        requests={requests}
        roles={roles.map(({ id, name, permissions }) => ({ id, name, permissions }))}
      />
    </div>
  );
}
