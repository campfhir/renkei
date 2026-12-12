import { isOrganizationBot } from '@renkei/agents';
import React from 'react';
import { redirect, notFound } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { resolveAgentAccess } from '@/lib/agents/access-grants';
import { loadBuilderData } from '@/lib/agents/builder-data';
import AgentEnabledToggle from '@/components/agent-enabled-toggle';
import { AgentBuilder } from '../../builder/agent-builder';
import { badgeToneClass } from '@renkei/ui';

export default async function EditAgentPage({
  params,
}: {
  params: Promise<{ agentId: string }>;
}): Promise<React.ReactNode> {
  const { agentId } = await params;

  const session = await getSessionFromCookies();
  if (!session) {
    redirect(signInUrl(`/agents/${agentId}/edit`));
  }

  // Access-scoped lookup (owner or unexpired grant): anyone else's agent
  // is a 404, never a hint.
  const access = await resolveAgentAccess(session.subject, agentId);
  if (!access) notFound();
  const agent = access.agent;

  // Builder data resolves against the OWNER: the agent runs on the owner's
  // grants, so the tool palette, and the "call another agent" list, must
  // describe the owner's world even when a grantee is doing the editing.
  const data = await loadBuilderData(access.ownerSubject, agentId);

  // No width cap here: the builder manages its own two-column layout.
  return (
    <div>
      <div className="mx-auto mb-6 lg:max-w-3xl">
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold">Edit “{agent.name}”</h1>
          {access.viewerIsOwner ? (
            <AgentEnabledToggle agent={agent} />
          ) : (
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                agent.enabled ? badgeToneClass('green') : badgeToneClass()
              }`}
            >
              {agent.enabled ? 'On' : 'Off'}
            </span>
          )}
        </div>
        {isOrganizationBot(access.ownerSubject) ? (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            This bot belongs to the organization: any admin can change it.
          </p>
        ) : null}
        <p className="text-sm text-gray-600 dark:text-gray-400">
          Changes apply to future tasks — anything it is working on keeps the instructions it
          started with.
        </p>
      </div>
      <AgentBuilder
        tools={data.tools}
        instances={data.instances}
        otherAgents={data.otherAgents}
        calendars={data.calendars}
        models={data.models}
        runLimits={data.runLimits}
        actApprovalPolicy={data.actApprovalPolicy}
        lockedTools={data.lockedTools}
        existing={agent}
        organization={isOrganizationBot(access.ownerSubject)}
      />
    </div>
  );
}
