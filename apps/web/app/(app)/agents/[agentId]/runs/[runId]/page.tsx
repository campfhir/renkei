import React from 'react';
import { redirect, notFound } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { resolveAgentAccess } from '@/lib/agents/access-grants';
import { getOwnerRunPageData } from '@/lib/agents/run-page-data';
import RunLive from './run-live';

/**
 * security: this is the owner's view, with every attempt's full content. A
 * grantee through an unexpired access grant shares it, because unredacted run
 * detail is the whole point of a troubleshooting share.
 *
 * why: only the first paint is fetched here. After that RunLive's own live
 * stream keeps the page current: its route re-runs this exact projection
 * (getOwnerRunPageData) on every change.
 */
export default async function AgentRunDetailPage({
  params,
}: {
  params: Promise<{ agentId: string; runId: string }>;
}): Promise<React.ReactNode> {
  const { agentId, runId } = await params;

  const session = await getSessionFromCookies();
  if (!session) {
    redirect(signInUrl(`/agents/${agentId}/runs/${runId}`));
  }

  const access = await resolveAgentAccess(session.subject, agentId);
  if (!access) notFound();
  const agent = access.agent;
  const data = await getOwnerRunPageData(access.ownerSubject, access.viewerIsOwner, agentId, runId);
  if (!data) notFound();

  return (
    <div className="mx-auto max-w-3xl">
      <RunLive
        agentId={agentId}
        runId={runId}
        agentName={agent.name}
        initialData={data}
        loadedAt={Date.now()}
      />
    </div>
  );
}
