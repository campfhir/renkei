import { notFound, redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { dayOf } from '@/lib/projects/plan';
import { loadProject } from '@/lib/projects/projects';
import DeliverableScreen from '../../../_components/deliverable-screen';
import { findDeliverable } from '../../../_components/project-screen.model';

/**
 * One deliverable of a project: what done looks like, whose it is, and
 * its sign-off. Not found for someone who is not on the project, and
 * for a deliverable the plan does not have.
 */
export default async function DeliverablePage({
  params,
}: {
  params: Promise<{ projectId: string; deliverableId: string }>;
}) {
  const { projectId, deliverableId } = await params;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/projects/${projectId}/deliverables/${deliverableId}`));
  const project = await loadProject(session.subject, projectId);
  if (!project || !findDeliverable(project, deliverableId)) notFound();
  return (
    <DeliverableScreen
      project={project}
      deliverableId={deliverableId}
      me={session.subject}
      today={dayOf(new Date())}
    />
  );
}
