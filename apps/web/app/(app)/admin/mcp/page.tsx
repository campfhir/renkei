import React from 'react';
import { redirect } from 'next/navigation';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import ServerManager from './server-manager';

/**
 * invariant: to the people who use it a server is a connector of its own, under
 * its own name: they add it on the Connectors page and switch it on in a chat.
 */
export default async function AdminMcpPage(): Promise<React.ReactNode> {
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    redirect(`/admin`);
  }

  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 text-xl font-bold">MCP servers</h1>
      <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
        Remote MCP servers your organization offers. Each one is a connector of its own: people find
        it by its name and icon among what they can connect, and switch it on in a chat like any
        other. A server signs each person in itself, uses one credential the organization holds, or
        is open. The context you write here helps the model and people pick the right server.
      </p>
      <ServerManager />
    </div>
  );
}
