import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { shelfNamed } from '@/lib/projects/closing';
import { dayOf } from '@/lib/projects/plan';
import { loadProjects } from '@/lib/projects/projects';
import ProjectsIndex from './_components/projects-index';

/**
 * Projects: the ones this person is on, each with how it is going. The
 * ones running show first; `?show=closed` and `?show=archived` are the
 * ones that ended and the ones put away.
 */
export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/projects`));
  const { show } = await searchParams;
  const projects = await loadProjects(session.subject);
  return <ProjectsIndex projects={projects} shelf={shelfNamed(show)} today={dayOf(new Date())} />;
}
