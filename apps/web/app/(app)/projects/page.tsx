import { wrapAsync } from '@campfhir/safe-functions/helpers';
import { tenantBlobStoreConfigured } from '@renkei/blob-store';
import { getOrgSettings } from '@renkei/settings';
import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { shelfNamed } from '@/lib/projects/closing';
import { dayOf } from '@/lib/projects/plan';
import { loadProjects, loadPublicProjects } from '@/lib/projects/projects';
import ProjectsIndex from './_components/projects-index';

/**
 * Projects: a chat box about all of them, and the ones this person is
 * on, under what they are on each as. The ones running show first;
 * `?show=closed` and `?show=archived` are the ones that ended and the
 * ones put away, `?show=public` the public ones they could follow.
 */
export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/projects`));
  const { show } = await searchParams;
  const [projects, open, uploads, settings] = await Promise.all([
    loadProjects(session.subject),
    loadPublicProjects(session.subject),
    wrapAsync(() => tenantBlobStoreConfigured(), 'DB_ERROR' as const),
    getOrgSettings(),
  ]);
  return (
    <ProjectsIndex
      projects={projects}
      open={open}
      shelf={show === 'public' ? 'public' : shelfNamed(show)}
      me={session.subject}
      today={dayOf(new Date())}
      composer={{
        uploads: uploads.ok && uploads.val,
        massUploadThreshold: settings.ok ? settings.val.massUploadThreshold : 10,
      }}
    />
  );
}
