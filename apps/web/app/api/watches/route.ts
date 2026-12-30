/**
 * Managing your own content watches from the UI.
 *
 * The MCP tools (jira_watch_project, confluence_watch_space) do the same
 * thing, and both write the same rows through the same helpers — a watch
 * created here is indistinguishable from one an assistant created, which is
 * the point. Asking an LLM to change a setting is a fine option, not the
 * only one.
 *
 * Every route is scoped to the caller's own subject. A watch belongs to the
 * user whose grant polls it, so there is nothing here an admin could
 * usefully do on someone else's behalf.
 */

import { NextRequest, NextResponse } from 'next/server';
import { ATLASSIAN, ATLASSIAN_CONFLUENCE } from '@renkei/provider-grants';
import { atlassianFetch, listOf, rec, str } from '@renkei/connector-atlassian';
import type { AuthedFetch } from '@renkei/delegate-client';
import { getSessionFromRequest, type Session } from '@/lib/session';
import {
  resolveAtlassianUserAccess,
  type AtlassianUserProvider,
} from '@/lib/atlassian-user-access';
import { upsertWatch, disableWatch, listWatches } from '@/lib/mcp-tools/content-watches';
import {
  graphStr as gstr,
  graphValues,
  resolveSharePointAccess,
  resolveSharePointSite,
  sharePointGet,
} from './sharepoint-access';
import { listSources, removeSource } from '@/lib/knowledge-sources';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

type WatchProvider = 'jira' | 'confluence' | 'sharepoint';
type AtlassianWatchProvider = 'jira' | 'confluence';

function isWatchProvider(value: unknown): value is WatchProvider {
  return value === 'jira' || value === 'confluence' || value === 'sharepoint';
}

function grantProviderFor(provider: AtlassianWatchProvider): AtlassianUserProvider {
  return provider === 'jira' ? ATLASSIAN : ATLASSIAN_CONFLUENCE;
}

const SCOPE_TYPE: Record<WatchProvider, 'project' | 'space' | 'drive'> = {
  jira: 'project',
  confluence: 'space',
  // A SharePoint document library and a personal OneDrive are the same thing
  // to Graph, and scope_key is the driveId for both.
  sharepoint: 'drive',
};

/** Every watch the caller has, each naming its provider: the Sources tab's read after its first. */
async function listEvery(session: Session): Promise<NextResponse> {
  const listed = await listSources(session.subject);
  if (!listed.ok) {
    logger.error(
      '{actor} opened their knowledge sources, but they could not be listed; the page showed none: {error}',
      { component: 'api/watches', ...who(session), error: listed.error }
    );
    return NextResponse.json({ error: listed.error }, { status: 500 });
  }
  return NextResponse.json({ watches: listed.sources });
}

/** GET — the caller's watches: one provider's with `?provider=`, every one's without. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const provider = request.nextUrl.searchParams.get('provider');
  if (provider === null) return listEvery(session);
  if (!isWatchProvider(provider)) {
    return NextResponse.json(
      { error: 'provider must be jira, confluence or sharepoint' },
      { status: 400 }
    );
  }

  const result = await listWatches({ subject: session.subject, accountId: '' }, provider);
  if (!result.ok) {
    logger.error(
      '{actor} opened their {provider} watches, but they could not be listed; the page showed an error: {error}',
      {
        component: 'api/watches',
        ...who(session),
        provider,
        error: result.error,
      }
    );
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json({ watches: result.watches });
}

/**
 * POST — start watching a scope.
 *
 * The scope is resolved against the provider first, as the tools do: it
 * proves the caller can actually see it, and supplies the display label so
 * the list never has to call out again to render.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const provider = rec(body).provider;
  const scopeKey = str(rec(body).scopeKey).trim();
  // A person has one OneDrive, so it is asked for by name, not by key.
  if (provider === 'sharepoint' && rec(body).onedrive === true) return watchOneDrive(session);
  if (!isWatchProvider(provider) || !scopeKey) {
    return NextResponse.json({ error: 'provider and scopeKey are required' }, { status: 400 });
  }

  if (rec(body).resume === true) return resumeWatch(session, provider, scopeKey);

  if (provider === 'sharepoint') {
    return watchLibrary(session, str(rec(body).site).trim(), scopeKey);
  }

  const access = await resolveAtlassianUserAccess(session.subject, grantProviderFor(provider));
  if (typeof access === 'string') return NextResponse.json({ error: access }, { status: 400 });

  const resolved = await resolveScope(provider, access, scopeKey);
  if (!resolved.ok) return NextResponse.json({ error: resolved.error }, { status: 400 });

  const result = await upsertWatch(
    { subject: session.subject, accountId: access.accountId },
    provider,
    SCOPE_TYPE[provider],
    resolved.key,
    resolved.label
  );
  if (!result.ok) {
    logger.error(
      '{actor} asked to watch the {provider} {scopeType} "{scope}", but the watch was not saved: {error}',
      {
        component: 'api/watches',
        ...who(session),
        accountId: access.accountId,
        provider,
        scopeType: SCOPE_TYPE[provider],
        scopeKey: resolved.key,
        scope: resolved.label,
        error: result.error,
      }
    );
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json({ created: result.created, scopeKey: resolved.key });
}

/**
 * Take up again a watch the caller stopped: the same row, its name and its
 * cursor kept, read through the connection they hold now. Only a watch of
 * their own is resumed; one they never had is added the usual way, where
 * the scope is checked against the provider.
 */
async function resumeWatch(
  session: Session,
  provider: WatchProvider,
  scopeKey: string
): Promise<NextResponse> {
  const owner = { subject: session.subject, accountId: '' };
  const listed = await listWatches(owner, provider);
  const stopped = listed.ok
    ? listed.watches.find((watch) => watch.scopeKey === scopeKey && !watch.enabled)
    : undefined;
  if (!stopped) {
    return NextResponse.json({ error: 'That source is not one you stopped.' }, { status: 404 });
  }
  const access =
    provider === 'sharepoint'
      ? await resolveSharePointAccess(session.subject)
      : await resolveAtlassianUserAccess(session.subject, grantProviderFor(provider));
  if (typeof access === 'string') return NextResponse.json({ error: access }, { status: 400 });

  const result = await upsertWatch(
    { subject: session.subject, accountId: access.accountId },
    provider,
    SCOPE_TYPE[provider],
    scopeKey,
    stopped.scopeLabel
  );
  if (!result.ok) {
    logger.error(
      '{actor} asked to resume updates of the {provider} {scopeType} "{scope}", but the watch was not saved; it stays stopped: {error}',
      {
        component: 'api/watches',
        ...who(session),
        provider,
        scopeType: SCOPE_TYPE[provider],
        scopeKey,
        scope: stopped.scopeLabel ?? scopeKey,
        error: result.error,
      }
    );
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json({ resumed: true, scopeKey });
}

/**
 * Take a source out of the caller's knowledge: their search and their
 * agents' search stop finding it at once. Renkei's copy is deleted when
 * theirs was the last; the answer does not say whether it was, since who
 * else has a source is nobody else's to learn.
 */
async function removeWatch(
  session: Session,
  provider: WatchProvider,
  scopeKey: string
): Promise<NextResponse> {
  const removed = await removeSource(session.subject, provider, scopeKey);
  if (removed.purge && !removed.purge.ok) {
    // Theirs is gone and nobody finds the source any more; what could not
    // be cleared is unreachable until somebody adds the source again.
    logger.error(
      '{actor} removed the {provider} source {scopeKey} from their knowledge and was the last to have it, but Renkei’s copy could not be fully cleared ({step}); the source is out of everyone’s search, and its leftover items stay stored: {error}',
      {
        component: 'api/watches',
        ...who(session),
        provider,
        scopeKey,
        step: removed.purge.step,
        error: removed.purge.error,
      }
    );
  } else if (removed.found) {
    logger.info('{actor} removed the {provider} source {scopeKey} from their knowledge', {
      component: 'api/watches',
      ...who(session),
      provider,
      scopeKey,
      copyDeleted: removed.purge !== null,
    });
  }
  return NextResponse.json({ found: removed.found });
}

/**
 * DELETE — stop watching (disables rather than deletes, keeping the cursor
 * and what is indexed), or with `remove=1` take the source out of the
 * caller's knowledge altogether.
 */
export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const provider = request.nextUrl.searchParams.get('provider');
  const scopeKey = request.nextUrl.searchParams.get('scopeKey');
  if (!isWatchProvider(provider) || !scopeKey) {
    return NextResponse.json({ error: 'provider and scopeKey are required' }, { status: 400 });
  }

  if (request.nextUrl.searchParams.get('remove') === '1') {
    return removeWatch(session, provider, scopeKey);
  }

  const result = await disableWatch(
    { subject: session.subject, accountId: '' },
    provider,
    SCOPE_TYPE[provider],
    scopeKey
  );
  if (!result.ok) {
    logger.error(
      '{actor} asked to stop watching the {provider} {scopeType} {scopeKey}, but the watch was not disabled; it keeps polling: {error}',
      {
        component: 'api/watches',
        ...who(session),
        provider,
        scopeType: SCOPE_TYPE[provider],
        scopeKey,
        error: result.error,
      }
    );
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json({ found: result.found });
}

/**
 * Start watching the caller's own OneDrive, the whole of it. To Graph it is
 * a drive like a library, so it is the same watch: what makes it theirs is
 * that /me/drive answered for it on their own connection, and its drive
 * type is recorded so the list can call it OneDrive.
 */
async function watchOneDrive(owner: Session): Promise<NextResponse> {
  const access = await resolveSharePointAccess(owner.subject);
  if (typeof access === 'string') return NextResponse.json({ error: access }, { status: 400 });

  const drive = await sharePointGet(access, '/me/drive?$select=id,driveType');
  if (!drive.ok) return NextResponse.json({ error: drive.error }, { status: 400 });
  const driveId = gstr(drive.body.id);
  if (!driveId) {
    return NextResponse.json({ error: 'Microsoft did not name your OneDrive.' }, { status: 400 });
  }

  const result = await upsertWatch(
    { subject: owner.subject, accountId: access.accountId },
    'sharepoint',
    'drive',
    driveId,
    'OneDrive',
    // What /me/drive names is a OneDrive whatever else it says: `business`
    // is a work or school one, `personal` a consumer one.
    gstr(drive.body.driveType) || 'business'
  );
  if (!result.ok) {
    logger.error('{actor} asked to index their OneDrive, but the watch was not saved: {error}', {
      component: 'api/watches',
      ...who(owner),
      accountId: access.accountId,
      driveId,
      error: result.error,
    });
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json({ created: result.created, scopeKey: driveId, label: 'OneDrive' });
}

/**
 * Start watching a SharePoint document library.
 *
 * The library is named by (site, driveId) rather than by driveId alone, and
 * the pair is checked against each other: the drive has to be one the SITE
 * actually lists. That is what makes the call self-validating — it proves the
 * caller can see the site, proves the drive is really one of its libraries,
 * and yields both display names in the one round trip, so the label matches
 * the "Site / Library" form sharepoint_watch_library writes. A bare driveId
 * would be accepted on faith and stored with no label at all.
 */
async function watchLibrary(owner: Session, site: string, driveId: string): Promise<NextResponse> {
  if (!site) {
    return NextResponse.json(
      { error: 'A site is required to watch a SharePoint library.' },
      { status: 400 }
    );
  }

  const access = await resolveSharePointAccess(owner.subject);
  if (typeof access === 'string') return NextResponse.json({ error: access }, { status: 400 });

  const resolvedSite = await resolveSharePointSite(access, site);
  if (!resolvedSite.ok) {
    return NextResponse.json({ error: resolvedSite.error }, { status: 400 });
  }

  const drives = await sharePointGet(
    access,
    `/sites/${resolvedSite.siteId}/drives?$select=id,name`
  );
  if (!drives.ok) return NextResponse.json({ error: drives.error }, { status: 400 });

  const library = graphValues(drives.body).find((drive) => gstr(drive.id) === driveId);
  if (!library) {
    return NextResponse.json(
      { error: 'That library is not one this site lists, or you cannot see it.' },
      { status: 400 }
    );
  }

  const label = `${resolvedSite.name} / ${gstr(library.name)}`;
  const result = await upsertWatch(
    { subject: owner.subject, accountId: access.accountId },
    'sharepoint',
    'drive',
    driveId,
    label
  );
  if (!result.ok) {
    logger.error(
      '{actor} asked to watch the SharePoint library "{scope}", but the watch was not saved: {error}',
      {
        component: 'api/watches',
        ...who(owner),
        accountId: access.accountId,
        driveId,
        scope: label,
        error: result.error,
      }
    );
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json({ created: result.created, scopeKey: driveId, label });
}

/**
 * Confirm the caller can see this scope, and get its label.
 *
 * Jira validates through the search endpoint rather than the project
 * endpoint on purpose — that is the call the poller makes, and the two need
 * different granular scopes (read:issue vs read:project), so checking with
 * the wrong one rejects projects the sync would read fine.
 */
async function resolveScope(
  provider: AtlassianWatchProvider,
  access: { auth: AuthedFetch; cloudId: string },
  scopeKey: string
): Promise<{ ok: true; key: string; label: string } | { ok: false; error: string }> {
  if (provider === 'jira') {
    const search = await atlassianFetch({
      product: 'jira',
      cloudId: access.cloudId,
      auth: access.auth,
      path: '/rest/api/3/search/jql',
      method: 'POST',
      json: { jql: `project = "${scopeKey.replace(/"/g, '')}"`, maxResults: 1, fields: ['key'] },
    });
    if (!search.ok) {
      return {
        ok: false,
        error:
          search.status === 401 || search.status === 403
            ? `Jira refused that project (${search.status}). Your connection may not carry the needed read scope.`
            : `Jira could not resolve project "${scopeKey}".`,
      };
    }
    // Best-effort label: this is the read:project:jira call, and a missing
    // display name must not block the watch.
    const project = await atlassianFetch({
      product: 'jira',
      cloudId: access.cloudId,
      auth: access.auth,
      path: `/rest/api/3/project/${encodeURIComponent(scopeKey)}`,
    });
    return {
      ok: true,
      key: scopeKey,
      label: (project.ok ? str(project.body.name) : '') || scopeKey,
    };
  }

  // Confluence watches are keyed by space id (what the v2 page listing
  // filters on), but people know their spaces by key — accept either.
  const byKey = await atlassianFetch({
    product: 'confluence',
    cloudId: access.cloudId,
    auth: access.auth,
    path: `/wiki/api/v2/spaces?keys=${encodeURIComponent(scopeKey)}&limit=1`,
  });
  const match = byKey.ok ? listOf(byKey.body, 'results')[0] : undefined;
  if (match) return { ok: true, key: str(match.id), label: str(match.name) || scopeKey };

  if (/^\d+$/.test(scopeKey)) {
    const byId = await atlassianFetch({
      product: 'confluence',
      cloudId: access.cloudId,
      auth: access.auth,
      path: `/wiki/api/v2/spaces/${encodeURIComponent(scopeKey)}`,
    });
    if (byId.ok && str(byId.body.id)) {
      return { ok: true, key: str(byId.body.id), label: str(byId.body.name) || scopeKey };
    }
  }
  return { ok: false, error: `No Confluence space "${scopeKey}" is visible to you.` };
}
