import React from 'react';
import { redirect } from 'next/navigation';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { listReportViews } from '@/lib/reports/read';
import ReportsList from './reports-list';

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ report?: string; kind?: string }>;
}): Promise<React.ReactNode> {
  if (!(await checkAccess([ROLE_OPERATOR]))) redirect('/admin');
  const { report, kind } = await searchParams;
  const reports = await listReportViews({}).catch(() => null);
  if (!reports) {
    return (
      <div>
        <h2 className="mb-2 text-lg font-semibold">Error</h2>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          Unable to connect to the database. Please try again later.
        </p>
      </div>
    );
  }
  return (
    <div className="max-w-3xl">
      <h1 className="mb-4 text-xl font-bold">Reports</h1>
      <ReportsList reports={reports} open={report ?? null} kind={kind ?? null} />
    </div>
  );
}
