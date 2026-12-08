/**
 * A host's CI service accounts (lib/ci/accounts.ts) — operators only. A
 * secret is write-only: a blank one on save keeps what is stored.
 * Bitbucket has an account for each workspace; GitHub has the one.
 *
 *   PUT /api/admin/ci-accounts/bitbucket { workspace, auth: 'oauth' | 'bearer' | 'basic', clientId?, email?, token? }
 *                                          → adds the workspace's account, or changes it
 *   PUT /api/admin/ci-accounts/github    { org, appId, privateKey? }
 *   DELETE /api/admin/ci-accounts/bitbucket?workspace=acme → forgets that workspace's account
 *   DELETE /api/admin/ci-accounts/github                   → forgets the account
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import {
  removeBitbucketAccount,
  removeGithubAccount,
  saveBitbucketAccount,
  saveGithubAccount,
} from '@/lib/ci/accounts';
import { isRecord } from '@renkei/guards';
import { forgetRunners } from '@/lib/ci/runners';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

type Params = { params: Promise<{ host: string }> };
const HOST_NAMES = { bitbucket: 'Bitbucket', github: 'GitHub' } as const;

function hostOf(value: string): 'bitbucket' | 'github' | null {
  return value === 'bitbucket' || value === 'github' ? value : null;
}

export async function PUT(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const host = hostOf((await params).host);
  if (!host) return NextResponse.json({ error: 'Not a host' }, { status: 404 });
  const body: unknown = await request.json().catch(() => null);
  const saved =
    host === 'bitbucket' ? await saveBitbucketAccount(body) : await saveGithubAccount(body);
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
  const workspace =
    host === 'bitbucket' && isRecord(body) && typeof body.workspace === 'string'
      ? body.workspace.trim()
      : '';
  forgetRunners();
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'ci.account_saved',
    targetKind: 'ci_account',
    targetLabel: HOST_NAMES[host],
    details: { host, ...(workspace ? { workspace } : {}) },
  });
  logger.info('{actor} saved the {host} CI service account{of}', {
    component: 'api/admin/ci-accounts',
    ...who(session),
    host: HOST_NAMES[host],
    of: workspace ? ` for workspace ${workspace}` : '',
    ...(workspace ? { workspace } : {}),
  });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const host = hostOf((await params).host);
  if (!host) return NextResponse.json({ error: 'Not a host' }, { status: 404 });
  const workspace = request.nextUrl.searchParams.get('workspace')?.trim() ?? '';
  if (host === 'bitbucket' && !workspace) {
    return NextResponse.json(
      { error: 'Name the workspace whose account to forget.' },
      { status: 400 }
    );
  }
  const removed =
    host === 'bitbucket' ? await removeBitbucketAccount(workspace) : await removeGithubAccount();
  if (!removed.ok) return NextResponse.json({ error: removed.error }, { status: 500 });
  forgetRunners();
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'ci.account_removed',
    targetKind: 'ci_account',
    targetLabel: HOST_NAMES[host],
    details: { host, ...(workspace ? { workspace } : {}) },
  });
  logger.info('{actor} removed the {host} CI service account{of}', {
    component: 'api/admin/ci-accounts',
    ...who(session),
    host: HOST_NAMES[host],
    of: workspace ? ` for workspace ${workspace}` : '',
    ...(workspace ? { workspace } : {}),
  });
  return NextResponse.json({ ok: true });
}
