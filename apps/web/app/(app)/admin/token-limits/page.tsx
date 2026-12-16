import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { readTokenLimitAdminView } from '@/lib/token-limits/admin';
import { TokenLimitsForm } from './token-limits-form';

/** invariant: a person's weekly and monthly limits count their agents' runs too. */
export default async function TokenLimitsPage(): Promise<React.ReactNode> {
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    redirect(`/admin`);
  }
  const view = await readTokenLimitAdminView();
  if (!view) {
    return (
      <div>
        <h2 className="mb-2 text-lg font-semibold">Error</h2>
        <p className="text-sm text-gray-600 dark:text-gray-400">Could not read the token limits.</p>
      </div>
    );
  }
  return (
    <div className="max-w-4xl">
      <h1 className="mb-1 text-xl font-bold">Token limits</h1>
      <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
        The most tokens one person may spend, counting their chats and their bots together. At a
        limit, no new chat turn or bot task starts for them until it resets; whatever is already
        running finishes. Changes take effect within a minute and are recorded in the{' '}
        <Link href={`/admin/audit`} className="text-blue-600 hover:underline dark:text-blue-400">
          audit trail
        </Link>
        .
      </p>
      <TokenLimitsForm initial={view} />
    </div>
  );
}
