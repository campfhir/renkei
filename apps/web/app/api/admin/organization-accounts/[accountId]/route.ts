/**
 * One of the organization's connector accounts: change its name, its
 * ceiling or who may use it, or take it away (its service account's
 * sign-in goes with it).
 */

import { invalidateToolCatalogCache } from '@/lib/mcp-tools/tool-catalog';
import { NextRequest, NextResponse } from 'next/server';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import {
  removeOrganizationAccount,
  updateOrganizationAccount,
} from '@/lib/organization-accounts/accounts';
import { PRODUCT_LABELS } from '@/lib/organization-accounts/rules';

interface Params {
  params: Promise<{ accountId: string }>;
}

function isId(value: string): boolean {
  return /^[0-9a-f-]{36}$/i.test(value);
}

export async function PATCH(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId } = await params;
  if (!isId(accountId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body: unknown = await request.json().catch(() => null);
  const updated = await updateOrganizationAccount(accountId, body);
  if (!updated.ok) return NextResponse.json({ error: updated.error }, { status: updated.status });
  const account = updated.value;
  // Everyone's tool list may have changed with it (the catalog is cached per person).
  invalidateToolCatalogCache();
  logger.info(
    '{actor} changed the organization’s {product} account "{account}": it is now {ceiling}, open to {people} people and {groups} groups',
    {
      component: 'api/admin/organization-accounts',
      ...who(access),
      accountId: account.id,
      account: account.name,
      product: PRODUCT_LABELS[account.product],
      ceiling: account.ceiling,
      people: account.subjects.length,
      groups: account.groups.length,
    }
  );
  recordAuditEvent({
    actorSubject: access.subject,
    action: 'organization-account.changed',
    targetKind: 'organization account',
    targetLabel: account.name,
    details: {
      product: account.product,
      ceiling: account.ceiling,
      subjects: account.subjects,
      groups: account.groups,
    },
  });
  return NextResponse.json({ account });
}

export async function DELETE(_request: NextRequest, { params }: Params): Promise<NextResponse> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId } = await params;
  if (!isId(accountId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const removed = await removeOrganizationAccount(accountId);
  if (!removed.ok) return NextResponse.json({ error: removed.error }, { status: removed.status });
  const { account, signedOut } = removed.value;
  // Everyone's tool list may have changed with it (the catalog is cached per person).
  invalidateToolCatalogCache();
  logger.info('{actor} removed the organization’s {product} account "{account}"; {signIn}', {
    component: 'api/admin/organization-accounts',
    ...who(access),
    accountId: account.id,
    account: account.name,
    product: PRODUCT_LABELS[account.product],
    signIn: signedOut
      ? 'its service account was signed out'
      : 'there was no sign-in of its own to remove',
  });
  recordAuditEvent({
    actorSubject: access.subject,
    action: 'organization-account.removed',
    targetKind: 'organization account',
    targetLabel: account.name,
    details: { product: account.product },
  });
  return NextResponse.json({ success: true });
}
