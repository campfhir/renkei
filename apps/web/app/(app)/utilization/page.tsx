import { requireAuth } from '@/lib/require-auth';
import { getUtilizationReport } from './actions';
import { DEFAULT_PERIOD_KEY } from './window';
import { headers } from 'next/headers';
import UtilizationViewer from './utilization-viewer';

/** security: the subject is decided inside the action from the session. */
export default async function UtilizationPage() {
  await requireAuth(`/utilization`);

  // why: the first render has no browser to ask, so it uses the zone the
  // viewer's proxy or CDN forwards when one does. The client re-fetches in
  // its own zone the moment the period changes, and the footnote names
  // the zone in use either way.
  const forwardedZone = (await headers()).get('x-vercel-ip-timezone') ?? undefined;
  const initial = await getUtilizationReport(DEFAULT_PERIOD_KEY, forwardedZone);

  return <UtilizationViewer initial={initial} />;
}
