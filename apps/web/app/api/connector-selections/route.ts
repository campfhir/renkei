/**
 * invariant: for a built-in connector a selection is a layout preference and
 * never registers or unregisters a tool. For a remote MCP server that asks no
 * sign-in of the person (open, or on the organization's credential) it is the
 * taking up itself (`takenUp`, @renkei/connector-mcp): adding it makes its
 * tools theirs and removing it takes them away, so the person's cached tool
 * list is dropped either way.
 *
 * why: PUT and DELETE answer with the full list so the page can replace its
 * state rather than patch it. The key must name a connector the org offers
 * this person, by the rules the page's catalog uses: a hidden connector added
 * would put an empty card on the page and imply an entitlement that the
 * projection would then refuse.
 */

import { NextRequest, NextResponse } from 'next/server';
import { setConnectorPrefs } from '@renkei/user-prefs';
import { getSessionFromRequest } from '@/lib/session';
import { resolveUserCatalog } from '@/lib/connectors/user-catalog';
import { resolveAudienceAllows } from '@/lib/connectors/audience';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import { invalidateToolCatalogCache } from '@/lib/mcp-tools/tool-catalog';

async function connectorFrom(request: NextRequest): Promise<string | null> {
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const connector = 'connector' in body ? body.connector : undefined;
  return typeof connector === 'string' && connector.length > 0 ? connector : null;
}

async function change(
  request: NextRequest,
  apply: (added: string[], connector: string) => string[]
): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const connector = await connectorFrom(request);
  if (!connector) {
    return NextResponse.json({ error: 'connector is required' }, { status: 400 });
  }

  const catalog = await resolveUserCatalog(session.subject, {
    audienceAllows: await resolveAudienceAllows(session.subject),
    fresh: true,
  });
  if (!catalog.available.some((entry) => entry.capabilityKey === connector)) {
    return NextResponse.json({ error: 'Unknown or unavailable connector' }, { status: 400 });
  }

  // why: a product from before its servers were connectors of their own is
  // already each of them in the catalog, so taking one off leaves the others.
  const added = apply(catalog.added, connector);
  const saved = await setConnectorPrefs(session.subject, { added });
  if (!saved.ok) {
    logger.error(
      '{actor} changed which connectors show on their Connectors page ({connector}), but the selection was not saved: {error}',
      {
        component: 'api/connector-selections',
        ...who(session),
        connector,
        error: saved.err.message ?? saved.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  }
  invalidateToolCatalogCache(session.subject);
  return NextResponse.json({ added });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  return change(request, (added, connector) =>
    added.includes(connector) ? added : [...added, connector]
  );
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  return change(request, (added, connector) => added.filter((key) => key !== connector));
}
