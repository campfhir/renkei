import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { dayOf } from '@/lib/projects/plan';
import NewProject from '../_components/new-project';

/** Start a project: what it is for, who is on it, and a first plan. */
export default async function NewProjectPage() {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/projects/new`));
  return (
    <NewProject
      me={{ subject: session.subject, name: session.actor.displayName }}
      today={dayOf(new Date())}
    />
  );
}
