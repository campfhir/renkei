/**
 * The Bitbucket workspace webhooks pull request watches hear through, for
 * the connector's admin page: GET lists the administrator's workspaces
 * and where each one's webhook stands; POST registers one workspace's (or
 * brings it up to date). Both act on Bitbucket as the administrator
 * themselves, through their own connection
 * (lib/code/bitbucket-workspace-hooks.ts).
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { loadKeyring } from '@renkei/crypto';
import { getConnectorConfig } from '@renkei/connector-config';
import { isRecord } from '@renkei/guards';
import { ATLASSIAN_BITBUCKET_CONNECTOR } from '@/lib/atlassian-app';
import { recordAuditEvent } from '@/lib/audit-events';
import { bitbucketAuthOf } from '@/lib/code/bitbucket-browse';
import {
  bitbucketWebhookUrl,
  listWorkspaceHooks,
  registerWorkspaceHook,
} from '@/lib/code/bitbucket-workspace-hooks';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

const COMPONENT = 'api/admin/connectors/atlassian-bitbucket/webhooks';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const origin = await getOrigin(request);
  const base = origin.ok ? origin.val : '';
  const listed = await listWorkspaceHooks(
    bitbucketAuthOf({ subject: access.subject, origin: base }),
    base
  );
  // 409, as the Code pages answer a Bitbucket read that could not be made:
  // most often the administrator has not connected Bitbucket themselves.
  if (!listed.ok) {
    return NextResponse.json(
      {
        error: `Your Bitbucket workspaces could not be read (${listed.error}). Connect Bitbucket yourself on the Connectors page, then open this page again.`,
      },
      { status: 409 }
    );
  }
  return NextResponse.json({ url: bitbucketWebhookUrl(base), workspaces: listed.workspaces });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body: unknown = await request.json().catch(() => null);
  const workspace = isRecord(body) && typeof body.workspace === 'string' ? body.workspace : '';
  if (!workspace) return NextResponse.json({ error: 'workspace is required' }, { status: 400 });
  const about = { component: COMPONENT, ...who(access), workspace };

  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  const config = keyResult.ok
    ? await getConnectorConfig(ATLASSIAN_BITBUCKET_CONNECTOR, keyResult.val)
    : null;
  if (!config?.ok) {
    logger.error(
      '{actor} asked to register the Bitbucket webhook for workspace {workspace}, but the connector configuration could not be read; nothing was registered',
      about
    );
    return NextResponse.json({ error: 'Could not read connector config' }, { status: 500 });
  }
  const secret = config.val?.secrets.webhookSecret;
  if (typeof secret !== 'string' || !secret) {
    return NextResponse.json(
      { error: 'Save a webhook secret on the Bitbucket connector first.' },
      { status: 409 }
    );
  }

  const origin = await getOrigin(request);
  const base = origin.ok ? origin.val : '';
  const registered = await registerWorkspaceHook(
    bitbucketAuthOf({ subject: access.subject, origin: base }),
    workspace,
    base,
    secret
  );
  if (!registered.ok) {
    logger.warn(
      '{actor} asked to register the Bitbucket webhook for workspace {workspace}, but Bitbucket refused; nothing was registered: {error}',
      { ...about, error: registered.error }
    );
    return NextResponse.json({ error: registered.error }, { status: 409 });
  }
  logger.info(
    '{actor} {did} the Bitbucket webhook for workspace {workspace}; its repositories’ pull request updates now reach Renkei',
    { ...about, did: registered.created ? 'registered' : 'updated' }
  );
  recordAuditEvent({
    actorSubject: access.subject,
    action: 'connector.configured',
    targetKind: 'connector',
    targetLabel: ATLASSIAN_BITBUCKET_CONNECTOR,
    details: { webhookWorkspace: workspace, created: registered.created },
  });
  return NextResponse.json({ workspace, status: 'registered' });
}
