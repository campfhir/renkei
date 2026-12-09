import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { readBriefingAdminView } from '@/lib/briefing/admin';
import { BriefingAdminForm } from './briefing-admin-form';

/**
 * Briefings: whether people get a Home briefing at all, which connectors
 * one may read, and what each connector's digest is told to look for.
 */
export default async function BriefingAdminPage(): Promise<React.ReactNode> {
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    redirect(`/admin`);
  }
  const view = await readBriefingAdminView();
  if (!view) {
    return (
      <div>
        <h2 className="mb-2 text-lg font-semibold">Error</h2>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          Could not read the briefing settings.
        </p>
      </div>
    );
  }
  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 text-xl font-bold">Briefings</h1>
      <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
        Twice a day, what is new for a person is read from what they have connected and put together
        on their Home. It is read as them, and does not count against their token limits. Changes
        take effect within a minute, from the next briefing written, and are recorded in the{' '}
        <Link href={`/admin/audit`} className="text-blue-600 hover:underline dark:text-blue-400">
          audit trail
        </Link>
        .
      </p>
      <BriefingAdminForm initial={view} />
    </div>
  );
}
