import React from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ATLASSIAN, ATLASSIAN_CONFLUENCE, MICROSOFT } from '@renkei/provider-grants';
import { buttonClass } from '@renkei/ui';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { grantsFor } from '@/lib/connectors/user-catalog';
import { listSources } from '@/lib/knowledge-sources';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import { LIBRARY_LINKS } from '../nav.model';
import { indexableSources, type Source } from './sources.model';
import LibrarySearch from './search';
import LibrarySources from './library-sources';

/**
 * The Library: one search over everything Renkei has indexed for this
 * person (their tools' documents, tickets, pages and conversations, and
 * their own files and notes) and, live, over what their connected tools
 * find themselves. The searching identity is the session's, so the
 * results are always the person's own view (actions.ts).
 *
 * What the index is built from is the Sources sheet, a press away: the
 * list and its figures are read here and arrive with the page
 * (`?sources` opens it, which is where the old Sources address leads).
 * Managing files and browsing network shares keep their own pages,
 * linked from here.
 */
export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) {
    redirect(signInUrl(`/library`));
  }

  const [params, grants, listed] = await Promise.all([
    searchParams,
    grantsFor(session.subject),
    listSources(session.subject),
  ]);
  if (!listed.ok) {
    logger.error(
      '{actor} opened their Library, but their sources could not be listed; the Sources sheet reads them again from the browser: {error}',
      { component: 'library', ...who(session), error: listed.error }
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
  const addable = indexableSources({
    jira: grants.has(ATLASSIAN),
    confluence: grants.has(ATLASSIAN_CONFLUENCE),
    microsoft: microsoft ? { scopes: microsoft.requestedScopes } : undefined,
  });

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">Library</h1>
        <LibrarySources
          addable={addable}
          initial={initial}
          readAt={Date.now()}
          openAtStart={params.sources !== undefined}
        />
        {LIBRARY_LINKS.map((link) => (
          <Link key={link.href} href={link.href} className={buttonClass('secondary', 'sm')}>
            {link.label}
          </Link>
        ))}
      </div>
      <LibrarySearch />
    </div>
  );
}
