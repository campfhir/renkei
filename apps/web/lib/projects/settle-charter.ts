/**
 * Putting a charter in force once enough sponsors have said yes. Asked
 * after anything that can tip it: a sponsor's yes, the sponsors
 * changing, the project's rule changing.
 */

import { getDataStore } from '@renkei/db';
import { approvalCount, openCharter, type CharterView } from './charter';
import type { ProjectView } from './plan';

/** The version that became the charter in force just now, or null when none did. */
export async function settleCharter(
  project: Pick<ProjectView, 'id' | 'sponsors' | 'charterApproval' | 'charters'>
): Promise<CharterView | null> {
  const open = openCharter(project.charters);
  if (open?.status !== 'waiting') return null;
  const count = approvalCount(project, open);
  if (!count.enough) return null;
  await getDataStore().projects.updateCharter(project.id, open.id, {
    status: 'approved',
    decidedBy: count.said.at(-1) ?? null,
    decidedAt: new Date(),
    note: null,
  });
  return open;
}
