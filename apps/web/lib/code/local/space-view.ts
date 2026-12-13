/**
 * A local code space's page: what a chat space's page shows
 * (lib/chat/space-view.ts) and its chats' token spend. Everything comes
 * from the database — there is no checkout, environment or README to ask
 * a worker or a git host for (compare lib/code/space-view.ts).
 */

import type { SpaceAccess } from '@/lib/chat/access';
import { loadSpaceView, type SpaceView } from '@/lib/chat/space-view';
import { getSpaceRow } from '@/lib/chat/spaces';
import { loadCodeSpaceUsage, type CodeSpaceUsage } from '@/lib/code/usage';

export interface LocalCodeSpaceCore {
  view: SpaceView;
  usage: CodeSpaceUsage;
}

/** Null when the space is not a local code space, or the viewer cannot open it. */
export async function loadLocalCodeSpaceCore(
  viewerSubject: string,
  spaceId: string,
  access: SpaceAccess
): Promise<LocalCodeSpaceCore | null> {
  const space = await getSpaceRow(spaceId);
  if (!space?.local) return null;
  const [view, usage] = await Promise.all([
    loadSpaceView(viewerSubject, spaceId, access),
    loadCodeSpaceUsage(spaceId),
  ]);
  return view ? { view, usage } : null;
}
