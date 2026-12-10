/**
 * "Test search" for the web-search form: runs one real search with the
 * STORED configuration — the same request body and client a `web_search`
 * call sends — and hands back everything that came of it: the endpoint it
 * went to, how long it took, the answer, its citations, the queries the
 * model ran, and whether it searched at all. An operator sees from the
 * connector page whether the deployment answers, without a chat, an agent
 * or a model of their own in between.
 *
 * Runs on a saved but disabled configuration too, so a deployment can be
 * proved before it is switched on for everyone. Reads the row uncached:
 * a test straight after a save tests what was just saved.
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { loadKeyring } from '@renkei/crypto';
import { getConnectorConfig } from '@renkei/connector-config';
import { isRecord } from '@renkei/guards';
import { WEB_SEARCH_CONNECTOR, webSearchConfigFrom } from '@/lib/mcp-tools/web-search/config';
import { responsesEndpoint, runWebSearch } from '@/lib/mcp-tools/web-search/client';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

const MAX_QUERY_CHARS = 2_000;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const body: unknown = await request.json().catch(() => null);
  const query = isRecord(body) && typeof body.query === 'string' ? body.query.trim() : '';
  if (!query) {
    return NextResponse.json({ error: 'Type something to search for.' }, { status: 400 });
  }
  if (query.length > MAX_QUERY_CHARS) {
    return NextResponse.json(
      { error: `The query is too long (at most ${MAX_QUERY_CHARS} characters).` },
      { status: 400 }
    );
  }

  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyResult.ok) {
    logger.error(
      '{actor} ran a test web search, but the token encryption key could not be loaded; no search was run: {error}',
      {
        component: 'api/admin/connectors/web-search/test',
        ...who(access),
        error: keyResult.err.message ?? keyResult.err.type,
      }
    );
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }
  const stored = await getConnectorConfig(WEB_SEARCH_CONNECTOR, keyResult.val);
  if (!stored.ok || !stored.val) {
    return NextResponse.json({ error: 'Save the configuration first.' }, { status: 409 });
  }
  const config = webSearchConfigFrom(stored.val);
  if (!config) {
    return NextResponse.json(
      { error: 'The configuration is incomplete: it needs a base URL, a deployment and a key.' },
      { status: 409 }
    );
  }

  const endpoint = responsesEndpoint(config);
  const started = Date.now();
  const outcome = await runWebSearch(config, { query });
  const durationMs = Date.now() - started;

  if (!outcome.ok) {
    logger.warn(
      '{actor} ran a test web search against {endpoint}, but it failed ({kind}) after {durationMs} ms; the form shows the failure: {error}',
      {
        component: 'api/admin/connectors/web-search/test',
        ...who(access),
        endpoint,
        model: config.model,
        kind: outcome.error.kind,
        durationMs,
        error: outcome.error.message,
      }
    );
    return NextResponse.json(
      {
        error: outcome.error.message,
        kind: outcome.error.kind,
        endpoint,
        model: config.model,
        durationMs,
      },
      { status: 502 }
    );
  }

  logger.info(
    '{actor} ran a test web search against {endpoint}: {searchedOrNot}, {citationCount} citations in {durationMs} ms',
    {
      component: 'api/admin/connectors/web-search/test',
      ...who(access),
      endpoint,
      model: config.model,
      searchedOrNot: outcome.val.searched ? 'it searched' : 'it answered without searching',
      citationCount: outcome.val.citations.length,
      durationMs,
    }
  );
  return NextResponse.json({
    ok: true,
    endpoint,
    model: config.model,
    enabled: stored.val.enabled,
    durationMs,
    result: outcome.val,
  });
}
