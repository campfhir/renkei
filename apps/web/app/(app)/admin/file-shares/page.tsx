import React from 'react';
import { redirect } from 'next/navigation';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import ShareList from './share-list';

export default async function AdminFileSharesPage(): Promise<React.ReactNode> {
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    redirect(`/admin`);
  }

  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 text-xl font-bold">File shares</h1>
      <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
        Network file shares reachable over SMB or SFTP with a service credential you manage here.
        Access is granted per person inside Renkei — someone without a grant cannot even see that a
        share exists — and can be narrowed to specific folders on each share&apos;s page.
      </p>
      <ShareList />
    </div>
  );
}
