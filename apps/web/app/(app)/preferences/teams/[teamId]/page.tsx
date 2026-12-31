import React from 'react';
import { notFound, redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { listIdentities } from '@/lib/identity';
import { teamDetail } from '@/lib/teams/service';
import TeamScreen from './team-screen';

/** One team: its people and its context. Someone only asked in answers on Teams. */
export default async function TeamPage({
  params,
}: {
  params: Promise<{ teamId: string }>;
}): Promise<React.ReactNode> {
  const { teamId } = await params;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/teams/${teamId}`));
  const detail = await teamDetail(session, teamId);
  if ('ok' in detail) notFound();
  // Only a leader asks people in, so only a leader is handed the people to choose from.
  const people = detail.canManage ? await listIdentities() : [];
  return (
    <TeamScreen
      id={detail.id}
      name={detail.name}
      me={session.subject}
      canManage={detail.canManage}
      canLeave={detail.canLeave}
      members={detail.members}
      people={people}
      context={detail.context.markdown}
      contextMax={detail.context.maxChars}
      contextUnavailable={detail.context.unavailable}
    />
  );
}
