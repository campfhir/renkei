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
import { listSources } from '@/lib/knowledge-sources';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import { indexableSources, type Source } from '../sources.model';
import SourcesList from './sources-list';

/**
 * What this person's knowledge is built from: the Jira projects, Confluence
 * spaces, SharePoint libraries and OneDrive they chose to index, in one list.
 * Connecting is Connectors' business; indexing is only here. The list and
 * its figures are read here and arrive with the page; the list reads them
 * again only while a source is still being indexed.
 */
export default async function KnowledgeSourcesPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) {
    redirect(signInUrl(`/knowledge/sources`));
  }

  const [grants, listed] = await Promise.all([
    grantsFor(session.subject),
    listSources(session.subject),
  ]);
  if (!listed.ok) {
    logger.error(
      '{actor} opened their knowledge sources, but they could not be listed; the page reads them again from the browser: {error}',
      { component: 'knowledge/sources', ...who(session), error: listed.error }
    );
  }
  const initial: Source[] | null = listed.ok
    ? listed.sources.map((source) => ({
        provider: source.provider,
        scopeKey: source.scopeKey,
        scopeLabel: source.scopeLabel,
        driveType: source.driveType,
        enabled: source.enabled,
        lastSyncedAt: source.lastSyncedAt ? new Date(source.lastSyncedAt).toISOString() : null,
        indexedObjects: source.indexedObjects,
        queuedObjects: source.queuedObjects,
        syncStatus: source.syncStatus,
      }))
    : null;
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
            Nothing can be added yet. Connect Jira, Confluence or Microsoft 365 on{' '}
            <Link href="/connectors" className="text-blue-600 hover:underline dark:text-blue-400">
              Connectors
            </Link>{' '}
            and its projects, spaces, libraries or your OneDrive can be indexed here.
          </p>
        </Card>
      )}
      <SourcesList addable={sources} initial={initial} readAt={Date.now()} />
    </div>
  );
}
