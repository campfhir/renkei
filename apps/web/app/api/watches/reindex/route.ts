/**
 * Rebuild one watch from scratch: drop what Renkei has indexed for that
 * scope and reset the cursor so the next sweep re-reads the whole thing.
 *
 * To be unambiguous, because the word "delete" near a Jira project or a
 * document library is alarming: this deletes ROWS IN knowledge_chunks —
 * Renkei's own indexed copy. It issues no write of any kind to Jira,
 * Confluence or SharePoint, and the only provider calls the rebuild makes
 * afterwards are reads. No document is touched.
 *
 * The purge is what makes this a rebuild rather than a top-up. Re-reading
 * with the cursor cleared re-ingests everything currently in the project,
 * space or library, but issues deleted at the source, pages moved out of a
 * watched space, and content indexed under a since-changed extraction would
 * all survive untouched — the index would only ever grow. For SharePoint
 * that last case is the whole point right now: documents indexed while PDF
 * extraction was broken are sitting there as filename-only entries, and only
 * a rebuild re-reads them.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { getSessionFromRequest } from '@/lib/session';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import { isWatchProvider, purgeSource } from '@/lib/knowledge-sources';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const provider = typeof body?.provider === 'string' ? body.provider : '';
  const scopeKey = typeof body?.scopeKey === 'string' ? body.scopeKey.trim() : '';
  if (!isWatchProvider(provider) || !scopeKey) {
    return NextResponse.json({ error: 'provider and scopeKey are required' }, { status: 400 });
  }

  const watches = getDataStore().contentWatches;

  // Ownership is the authorization: a watch belongs to the subject whose
  // grant polls it, so only that person can rebuild it.
  const watch = await watches.findForSubject(session.subject, provider, scopeKey);
  if (!watch) return NextResponse.json({ error: 'No such watch' }, { status: 404 });

  // Both halves or it is not a rebuild: with the indexed items cleared but
  // the work built from the old content still queued, the consumer writes
  // every one of them back, and the rebuild looks as if it did nothing.
  const purge = await purgeSource(provider, scopeKey);
  if (!purge.ok) {
    logger.error(
      purge.step === 'indexed'
        ? '{actor} asked to rebuild the {provider} watch "{scope}", but its indexed content could not be purged; nothing was changed: {error}'
        : '{actor} asked to rebuild the {provider} watch "{scope}": its {purged} indexed chunks were purged, but the ingest work already queued could not be discarded; the cursor was left as it was and the next sweep will not re-read the scope: {error}',
      {
        component: 'api/watches/reindex',
        ...who(session),
        watchId: watch.id,
        provider,
        scopeKey,
        scope: watch.scopeLabel ?? scopeKey,
        purged: purge.purged,
        error: purge.error,
      }
    );
    return NextResponse.json(
      {
        error:
          purge.step === 'indexed'
            ? 'Could not clear the indexed content.'
            : 'Could not clear work already queued for this scope.',
      },
      { status: 500 }
    );
  }

  // Cursor cleared last: if the purge failed above we never got here, so a
  // watch can't end up with its content gone AND its cursor still claiming
  // the content is current.
  // Null last_synced_at, not NOW(): the sweep treats never-synced watches
  // as due immediately, so the rebuild starts on the next pass rather than
  // waiting out a full interval.
  await watches.resetForRebuild(watch.id);

  return NextResponse.json({
    purged: purge.purged,
    discarded: purge.discarded,
    label: watch.scopeLabel ?? scopeKey,
  });
}
