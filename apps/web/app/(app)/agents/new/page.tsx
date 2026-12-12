/**
 * "New bot": the short form. A name, the job in plain words, what to
 * watch and who it works with; the instructions and tools are worked out
 * from the job when the form is sent (new-bot-form.tsx). The builder with
 * every setting is one link away, at /agents/new/full.
 */

import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { listAvailableTools } from '@/lib/mcp-tools/tool-catalog';
import { listAgents } from '@/lib/agents/store';
import NewBotForm from './new-bot-form';
import { watchChoicesFor } from './new-bot-form.model';

export default async function NewAgentPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) {
    redirect(signInUrl(`/agents/new`));
  }

  const [tools, agents] = await Promise.all([
    listAvailableTools(session.subject),
    listAgents(session.subject),
  ]);
  // A connector's tools are in the person's list only while it is on for
  // them and connected: that is how the form knows what can be watched.
  const connectors = [
    ...new Set(tools.flatMap((tool) => (tool.connector ? [tool.connector] : []))),
  ];

  return (
    <div className="mx-auto max-w-2xl">
      <Link href="/agents" className="text-sm text-blue-600 hover:underline dark:text-blue-400">
        ‹ Bots
      </Link>
      <h1 className="mb-1 mt-2 text-xl font-bold">New bot</h1>
      <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
        Describe the job the way you would to a new coworker. You can change anything later.
      </p>
      <NewBotForm
        watchChoices={watchChoicesFor(connectors)}
        teammateChoices={agents.map((agent) => ({ id: agent.id, name: agent.name }))}
      />
    </div>
  );
}
