/**
 * The Bitbucket workspace webhook pull request watches hear through
 * (lib/ci/workspace-webhook.ts) — operators only, and Bitbucket only: a
 * GitHub App's webhook is the App's own.
 *
 *   GET  /api/admin/ci-accounts/bitbucket/webhook → where the service account's workspace stands
 *   POST                                          → registers it, or brings it up to date
 *
 * Bitbucket signs deliveries with the Bitbucket connector's webhook
 * secret. When none is stored yet, one is made here and stored once
 * Bitbucket has taken the webhook, so there is nothing to type.
 */

import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { loadKeyring } from '@renkei/crypto';
import {
  getConnectorConfig,
  invalidateConnectorConfigCache,
  setConnectorConfig,
} from '@renkei/connector-config';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { ATLASSIAN_BITBUCKET_CONNECTOR } from '@/lib/atlassian-app';
import { recordAuditEvent } from '@/lib/audit-events';
import { readAccounts } from '@/lib/ci/accounts';
import { readWorkspaceWebhook, registerWorkspaceWebhook } from '@/lib/ci/workspace-webhook';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

type Params = { params: Promise<{ host: string }> };
const COMPONENT = 'api/admin/ci-accounts/webhook';

async function originOf(request: NextRequest): Promise<string> {
  const origin = await getOrigin(request);
  return origin.ok ? origin.val : '';
}

export async function GET(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if ((await params).host !== 'bitbucket')
    return NextResponse.json({ error: 'Not a host with a webhook to register' }, { status: 404 });
  const accounts = await readAccounts();
  if (!accounts.ok) return NextResponse.json({ error: accounts.error }, { status: 500 });
  const account = accounts.value.bitbucket;
  return NextResponse.json({
    webhook: account ? await readWorkspaceWebhook(account, await originOf(request)) : null,
  });
}

export async function POST(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if ((await params).host !== 'bitbucket')
    return NextResponse.json({ error: 'Not a host with a webhook to register' }, { status: 404 });
  const accounts = await readAccounts();
  if (!accounts.ok) return NextResponse.json({ error: accounts.error }, { status: 500 });
  const account = accounts.value.bitbucket;
  if (!account) {
    return NextResponse.json(
      { error: 'Save the Bitbucket service account first.' },
      { status: 409 }
    );
  }
  const about = { component: COMPONENT, ...who(session), workspace: account.workspace };

  const key = loadKeyring('TOKEN_ENCRYPTION_KEY');
  const read = key.ok ? await getConnectorConfig(ATLASSIAN_BITBUCKET_CONNECTOR, key.val) : null;
  if (!key.ok || !read?.ok) {
    logger.error(
      '{actor} asked to register the Bitbucket webhook for workspace {workspace}, but the Bitbucket connector’s settings could not be read; nothing was registered',
      about
    );
    return NextResponse.json(
      { error: 'The Bitbucket connector’s settings could not be read.' },
      { status: 500 }
    );
  }
  const connector = read.val;
  // The receiving route answers only for a connector that is switched on.
  if (!connector?.enabled) {
    return NextResponse.json(
      {
        error:
          'Pull request updates are taken only while the Bitbucket connector is switched on: set it up under Connectors first.',
      },
      { status: 409 }
    );
  }
  const stored = connector.secrets.webhookSecret;
  const secret = stored || randomBytes(32).toString('hex');

  const origin = await originOf(request);
  const registered = await registerWorkspaceWebhook(account, origin, secret);
  if (!registered.ok) {
    logger.warn(
      '{actor} asked to register the Bitbucket webhook for workspace {workspace}, but it was refused; nothing was registered: {error}',
      { ...about, error: registered.error }
    );
    return NextResponse.json({ error: registered.error }, { status: 409 });
  }
  if (!stored) {
    const kept = await setConnectorConfig(
      ATLASSIAN_BITBUCKET_CONNECTOR,
      {
        enabled: connector.enabled,
        settings: connector.settings,
        secrets: { ...connector.secrets, webhookSecret: secret },
      },
      key.val
    );
    if (!kept.ok) {
      logger.error(
        '{actor} registered the Bitbucket webhook for workspace {workspace}, but its secret was not stored, so its deliveries will be refused until it is registered again: {error}',
        { ...about, error: kept.err.message ?? kept.err.type }
      );
      return NextResponse.json(
        { error: 'The webhook was registered but its secret was not stored; register it again.' },
        { status: 500 }
      );
    }
    invalidateConnectorConfigCache(ATLASSIAN_BITBUCKET_CONNECTOR);
  }
  logger.info(
    '{actor} {did} the Bitbucket webhook for workspace {workspace}; its repositories’ pull request updates now reach Renkei',
    { ...about, did: registered.created ? 'registered' : 'updated' }
  );
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'ci.account_saved',
    targetKind: 'ci_account',
    targetLabel: 'Bitbucket',
    details: {
      host: 'bitbucket',
      webhookWorkspace: account.workspace,
      created: registered.created,
    },
  });
  // Read back, so the dialog shows the webhook as Bitbucket now has it.
  return NextResponse.json({ webhook: await readWorkspaceWebhook(account, origin) });
}
