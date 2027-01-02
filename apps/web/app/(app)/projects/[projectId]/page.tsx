import { has } from '@/lib/permissions';
import { notFound, redirect } from 'next/navigation';
import { after } from 'next/server';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { canKeepFiles } from '@/lib/projects/asking';
import { loadComposerSetup } from '@/lib/projects/composer-setup';
import { deferDescribe } from '@/lib/projects/describe-file';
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
  const [project, composer] = await Promise.all([
    loadProject(session.subject, projectId),
    loadComposerSetup(session.subject),
  ]);
  if (!project) notFound();
  // Files in SharePoint still waiting to be described are, as someone who keeps them looks.
  if (tabOf(tab) === 'files' && project.folder && canKeepFiles(project.myRole))
    deferDescribe(session.subject, projectId, after);
  return (
    <ProjectScreen
      project={project}
      me={session.subject}
      tab={tabOf(tab)}
      today={dayOf(new Date())}
      composer={composer}
      chats={has(session.permissions, 'chat.use')}
    />
  );
}
