/**
 * A local code project's page: what a chat project's page shows
 * (lib/chat/project-view.ts) and its chats' token spend. Everything comes
 * from the database — there is no checkout, environment or README to ask
 * a worker or a git host for (compare lib/code/project-view.ts).
 */

import type { ProjectAccess } from '@/lib/chat/access';
import { loadProjectView, type ProjectView } from '@/lib/chat/project-view';
import { getProjectRow } from '@/lib/chat/projects';
import { loadCodeProjectUsage, type CodeProjectUsage } from '@/lib/code/usage';

export interface LocalCodeProjectCore {
  view: ProjectView;
  usage: CodeProjectUsage;
}

/** Null when the project is not a local code project, or the viewer cannot open it. */
export async function loadLocalCodeProjectCore(
  viewerSubject: string,
  projectId: string,
  access: ProjectAccess
): Promise<LocalCodeProjectCore | null> {
  const project = await getProjectRow(projectId);
  if (!project?.local) return null;
  const [view, usage] = await Promise.all([
    loadProjectView(viewerSubject, projectId, access),
    loadCodeProjectUsage(projectId),
  ]);
  return view ? { view, usage } : null;
}
