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
import { ORGANIZATION_BOT_SUBJECT } from '@renkei/agents';
import { loadBuilderData } from '@/lib/agents/builder-data';
import { isOrganizationAdmin } from '@/lib/agents/organization-bots';
import { AgentBuilder } from '../../builder/agent-builder';

export default async function NewAgentFullPage({
  searchParams,
}: {
  searchParams: Promise<{ organization?: string }>;
}): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) {
    redirect(signInUrl(`/agents/new/full`));
  }

  // `?organization=1` is an admin making a bot the organization owns: the
  // builder then offers what the organization has (its connector
  // accounts, its other bots), not what the admin has. Anybody else asking
  // for it is making their own.
  const asked = (await searchParams).organization === '1';
  const organization = asked && (await isOrganizationAdmin(session.subject));
  const data = await loadBuilderData(organization ? ORGANIZATION_BOT_SUBJECT : session.subject);

  // No width cap here: the builder manages its own two-column layout.
  return (
    <div>
      <div className="mx-auto mb-6 lg:max-w-3xl">
        <h1 className="mb-1 text-xl font-bold">
          {organization ? 'New bot for the organization' : 'New bot — all the settings'}
        </h1>
        {organization ? (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            This bot will belong to the organization, not to you: any admin can change it, and you
            say who may ask it once it is saved. It works through the organization’s connector
            accounts only, so it has no mailbox, calendar or messages of anybody’s. A change it
            wants to make waits for the person who asked it, or for an admin when it runs on a
            schedule.
          </p>
        ) : (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Tell the bot what to achieve and give it the tools it needs — it works out the steps on
            each task, and every change it wants to make waits for your go-ahead.{' '}
            <Link href="/agents/new" className="text-blue-600 hover:underline dark:text-blue-400">
              Use the short form instead
            </Link>
          </p>
        )}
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
        organization={organization}
      />
    </div>
  );
}
