import React from 'react';
import { redirect } from 'next/navigation';
import { getOrgSettings } from '@renkei/settings';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { isAdmin, listTeams } from '@/lib/teams/service';
import TeamsScreen from './teams-screen';

/** Preferences › Teams: the teams of people you are on, the ones you are asked into, and forming one. */
export default async function TeamsPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/teams`));
  const [listing, settings] = await Promise.all([listTeams(session), getOrgSettings()]);
  // The organization's wording for summarizing a person's teams is an administrator's to set.
  const prompt = isAdmin(session) && settings.ok ? settings.val.teamContextPrompt : null;
  return <TeamsScreen {...listing} prompt={prompt} />;
}
