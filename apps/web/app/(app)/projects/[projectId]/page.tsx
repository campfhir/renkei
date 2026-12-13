import { notFound, redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { dayOf } from '@/lib/projects/plan';
import { loadProject } from '@/lib/projects/projects';
import ProjectScreen from '../_components/project-screen';
import { tabOf } from '../_components/project-screen.model';

/**
 * One project: how it stands, its plan and its people, a tab each
 * (`?tab=plan`, `?tab=people`). Someone who is not on it gets the same
 * not-found as for a project that does not exist.
 */
export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { projectId } = await params;
  const { tab } = await searchParams;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/projects/${projectId}`));
  const project = await loadProject(session.subject, projectId);
  if (!project) notFound();
  return (
    <ProjectScreen
      project={project}
      me={session.subject}
      tab={tabOf(tab)}
      today={dayOf(new Date())}
    />
  );
}
