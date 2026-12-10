import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ATLASSIAN, ATLASSIAN_CONFLUENCE, MICROSOFT } from '@renkei/provider-grants';
import { Card } from '@renkei/ui';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { grantsFor } from '@/lib/connectors/user-catalog';
import KnowledgeTabs from '../tabs';
import LibraryTabs from '@/components/library-tabs';
import { indexableSources } from '../sources.model';
import SourcesList from './sources-list';

/**
 * What this person's knowledge is built from: the Jira projects, Confluence
 * spaces and SharePoint libraries they chose to index, in one list.
 * Connecting is Connectors' business; indexing is only here.
 */
export default async function KnowledgeSourcesPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) {
    redirect(signInUrl(`/knowledge/sources`));
  }

  const grants = await grantsFor(session.subject);
  const microsoft = grants.get(MICROSOFT);
  const sources = indexableSources({
    jira: grants.has(ATLASSIAN),
    confluence: grants.has(ATLASSIAN_CONFLUENCE),
    microsoft: microsoft ? { scopes: microsoft.requestedScopes } : undefined,
  });

  return (
    <div className="mx-auto max-w-3xl">
      <LibraryTabs current="/knowledge" />
      <h1 className="mb-1 text-xl font-bold">Knowledge</h1>
      <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">
        What Renkei keeps searchable from your tools. Every result is checked against the source for
        your own access before it is shown.
      </p>
      <KnowledgeTabs current="sources" />
      {sources.length === 0 && (
        <Card className="mb-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Nothing can be added yet. Connect Jira, Confluence or SharePoint on{' '}
            <Link href="/connectors" className="text-blue-600 hover:underline dark:text-blue-400">
              Connectors
            </Link>{' '}
            and its projects, spaces or libraries can be indexed here.
          </p>
        </Card>
      )}
      <SourcesList addable={sources} />
    </div>
  );
}
