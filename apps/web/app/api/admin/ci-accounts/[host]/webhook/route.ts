/**
 * The Bitbucket workspace webhook pull request watches hear through
 * (lib/ci/workspace-webhook.ts) — operators only, and Bitbucket only: a
 * GitHub App's webhook is the App's own.
 *
 *   GET  /api/admin/ci-accounts/bitbucket/webhook?workspace=acme → where that workspace stands
 *   POST                                                         → registers it, or brings it up to date
 *
 * Each workspace's account registers its own webhook, and Bitbucket signs
 * that workspace's deliveries with a secret of its own, kept with the
 * account. When the account has none yet, one is made here and stored
 * once Bitbucket has taken the webhook, so there is nothing to type.
 */

import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { loadKeyring } from '@renkei/crypto';
import { getConnectorConfig } from '@renkei/connector-config';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { ATLASSIAN_BITBUCKET_CONNECTOR } from '@/lib/atlassian-app';
import { recordAuditEvent } from '@/lib/audit-events';
import {
  bitbucketAccountFor,
  readAccounts,
  saveBitbucketWebhookSecret,
  type BitbucketAccount,
} from '@/lib/ci/accounts';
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

type Found = { account: BitbucketAccount } | { refusal: NextResponse };

/** The account of the workspace the request names. */
async function accountOf(request: NextRequest): Promise<Found> {
  const workspace = request.nextUrl.searchParams.get('workspace')?.trim() ?? '';
  if (!workspace) {
    return { refusal: NextResponse.json({ error: 'Name the workspace.' }, { status: 400 }) };
  }
  const accounts = await readAccounts();
  if (!accounts.ok) {
    return { refusal: NextResponse.json({ error: accounts.error }, { status: 500 }) };
  }
  const account = bitbucketAccountFor(accounts.value.bitbucket, workspace);
  return account
    ? { account }
    : {
        refusal: NextResponse.json(
          { error: `Save a Bitbucket service account for workspace ${workspace} first.` },
          { status: 409 }
        ),
      };
}

export async function GET(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if ((await params).host !== 'bitbucket')
    return NextResponse.json({ error: 'Not a host with a webhook to register' }, { status: 404 });
  const found = await accountOf(request);
  if ('refusal' in found) return found.refusal;
  return NextResponse.json({
    webhook: await readWorkspaceWebhook(found.account, await originOf(request)),
  });
}

export async function POST(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if ((await params).host !== 'bitbucket')
    return NextResponse.json({ error: 'Not a host with a webhook to register' }, { status: 404 });
  const found = await accountOf(request);
  if ('refusal' in found) return found.refusal;
  const { account } = found;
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
  const stored = account.webhookSecret;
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
    const kept = await saveBitbucketWebhookSecret(account.workspace, secret);
    if (!kept.ok) {
      logger.error(
        '{actor} registered the Bitbucket webhook for workspace {workspace}, but its secret was not stored, so its deliveries will be refused until it is registered again: {error}',
        { ...about, error: kept.error }
      );
      return NextResponse.json(
        { error: 'The webhook was registered but its secret was not stored; register it again.' },
        { status: 500 }
      );
    }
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
