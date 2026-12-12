/**
 * The organization's connector accounts, for the admin page: the list,
 * and adding one. An account is added signed out; its service account is
 * signed in from the page afterwards (`[accountId]/authorize`).
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import {
  createOrganizationAccount,
  listOrganizationAccounts,
} from '@/lib/organization-accounts/accounts';
import { PRODUCT_LABELS } from '@/lib/organization-accounts/rules';

export async function GET(): Promise<NextResponse> {
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ accounts: await listOrganizationAccounts() });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body: unknown = await request.json().catch(() => null);
  const created = await createOrganizationAccount(body, access.subject);
  if (!created.ok) return NextResponse.json({ error: created.error }, { status: created.status });
  const account = created.value;
  logger.info(
    '{actor} added the organization’s {product} account "{account}" ({ceiling}), open to {people} people and {groups} groups; its service account is not signed in yet',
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
    action: 'organization-account.created',
    targetKind: 'organization account',
    targetLabel: account.name,
    details: { product: account.product, ceiling: account.ceiling },
  });
  return NextResponse.json({ account: { ...account, connectedAs: null } }, { status: 201 });
}
