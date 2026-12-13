import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { dayOf } from '@/lib/projects/plan';
import { loadProjects } from '@/lib/projects/projects';
import ProjectsIndex from './_components/projects-index';

/** Projects: the ones this person is on, each with how it is going. */
export default async function ProjectsPage() {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/projects`));
  const projects = await loadProjects(session.subject);
  return <ProjectsIndex projects={projects} today={dayOf(new Date())} />;
}
