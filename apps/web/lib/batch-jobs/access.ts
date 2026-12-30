import { notFound } from 'next/navigation';
import { getOrgSettings } from '@renkei/settings';
import { ROLE_OPERATOR } from '@/lib/access';
import { idpGroupsFor } from '@/lib/identity';
import type { Session } from '@/lib/session';

/** The connector key an administrator scopes batch jobs by (Settings › connector audiences). */
export const BATCH_JOBS_KEY = 'batch-jobs';

/**
 * Who sees the Batch jobs screens: administrators, and the people in the
 * groups the organization named for the batch jobs connector. With no group
 * named it is administrators only — the opposite of every other connector,
 * where no rule means everyone, because most people never start a batch.
 */
export function batchJobsOpenTo(person: {
  isOperator: boolean;
  /** The group values the organization named for batch jobs; empty when none. */
  audience: readonly string[];
  groups: readonly string[];
}): boolean {
  if (person.isOperator) return true;
  return person.audience.some((value) => person.groups.includes(value));
}

/** The same for a signed-in person; an unreadable setting or identity is "no". */
export async function canSeeBatchJobs(
  session: Pick<Session, 'subject' | 'roles'>
): Promise<boolean> {
  if (session.roles.includes(ROLE_OPERATOR)) return true;
  const settings = await getOrgSettings();
  if (!settings.ok) return false;
  const audience = settings.val.connectorAudiences?.[BATCH_JOBS_KEY] ?? [];
  if (audience.length === 0) return false;
  const groups = await idpGroupsFor(session.subject);
  if (!groups.ok) return false;
  return batchJobsOpenTo({ isOperator: false, audience, groups: groups.val });
}

/** A batch jobs page for someone it is hidden from is a page that is not there. */
export async function requireBatchJobs(session: Pick<Session, 'subject' | 'roles'>): Promise<void> {
  if (!(await canSeeBatchJobs(session))) notFound();
}
