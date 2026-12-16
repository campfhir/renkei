import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { getOrgUsageReport } from './actions';
import { DEFAULT_PERIOD_KEY } from './window';
import OrgUsageViewer from './usage-viewer';

/**
 * security: operator-only, checked here and again inside every server
 * action the viewer calls.
 */
export default async function OrgUsagePage({
  searchParams,
}: {
  searchParams: Promise<{ user?: string | string[]; period?: string | string[] }>;
}) {
  const query = await searchParams;
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    redirect(`/admin`);
  }

  const user = typeof query.user === 'string' ? query.user : null;
  const period = typeof query.period === 'string' ? query.period : DEFAULT_PERIOD_KEY;

  // why: the first render has no browser to ask, so it uses the zone the
  // viewer's proxy or CDN forwards when one does; the client re-fetches in
  // its own zone the moment the period or person changes.
  const forwardedZone = (await headers()).get('x-vercel-ip-timezone') ?? undefined;
  const initial = await getOrgUsageReport(period, forwardedZone, false, user);

  return <OrgUsageViewer initial={initial} />;
}
