import React from 'react';
import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import NewTeam from './new-team';

/** Preferences › Teams, a new team: it is made once it has a name. */
export default async function NewTeamPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/teams/new`));
  return <NewTeam />;
}
