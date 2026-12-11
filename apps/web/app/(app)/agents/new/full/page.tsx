/**
 * A new bot with every setting on one page: the builder (instructions by
 * section, the tool picker, each kind of watch, guardrails, the model).
 * The short form at /agents/new is where "New bot" goes; this page is its
 * "Set up everything myself", and where the builder's tour starts.
 */

import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { loadBuilderData } from '@/lib/agents/builder-data';
import { AgentBuilder } from '../../builder/agent-builder';

export default async function NewAgentFullPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) {
    redirect(signInUrl(`/agents/new/full`));
  }

  const data = await loadBuilderData(session.subject);

  // No width cap here: the builder manages its own two-column layout.
  return (
    <div>
      <div className="mx-auto mb-6 lg:max-w-3xl">
        <h1 className="mb-1 text-xl font-bold">New bot — all the settings</h1>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          Tell the bot what to achieve and give it the tools it needs — it works out the steps on
          each task, and every change it wants to make waits for your go-ahead.{' '}
          <Link href="/agents/new" className="text-blue-600 hover:underline dark:text-blue-400">
            Use the short form instead
          </Link>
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
      />
    </div>
  );
}
