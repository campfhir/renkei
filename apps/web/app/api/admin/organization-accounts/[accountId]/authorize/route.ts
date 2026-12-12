/**
 * Sign the service account of one of the organization's accounts in.
 *
 * The admin is sent to the product's own consent page, exactly as a
 * person connecting their own account is, and signs in there AS THE
 * SERVICE ACCOUNT. The pending row is the admin's — the callback requires
 * the same browser session — with the account it is for in
 * `connectorKey` (`pendingKeyOf`), which is what makes the callback seal
 * the grant for the organization rather than for the admin.
 */

import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import {
  getAtlassianApp,
  getAtlassianConfluenceApp,
  getAtlassianJsmApp,
  type AtlassianApp,
} from '@/lib/atlassian-app';
import { redirectToConsent } from '@/lib/consent-redirect';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import { PROVIDER_OF_PRODUCT, pendingKeyOf } from '@/lib/organization-accounts/accounts';
import { PRODUCT_LABELS, type OrganizationAccountProduct } from '@/lib/organization-accounts/rules';

/** The organization's app registration a product's sign-in goes through; null when it has none. */
async function appFor(
  product: OrganizationAccountProduct,
  origin: string
): Promise<AtlassianApp | null> {
  if (product === 'jira') return getAtlassianApp(origin);
  if (product === 'jsm') return getAtlassianJsmApp(origin);
  if (product === 'confluence') return getAtlassianConfluenceApp(origin);
  return null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ accountId: string }> }
): Promise<NextResponse> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId } = await params;
  const account = /^[0-9a-f-]{36}$/i.test(accountId)
    ? await getDataStore().organizationAccounts.get(accountId)
    : null;
  if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const label = PRODUCT_LABELS[account.product];

  const origin = await getOrigin(request);
  if (!origin.ok) {
    logger.error(
      '{actor} asked to sign in the service account of the organization’s {product} account "{account}", but the app origin could not be resolved; no sign-in was started: {error}',
      {
        component: 'api/admin/organization-accounts',
        ...who(access),
        accountId: account.id,
        account: account.name,
        product: label,
        error: origin.err.message ?? origin.err.type,
      }
    );
    return NextResponse.json({ error: 'Config error' }, { status: 500 });
  }
  const app = await appFor(account.product, origin.val);
  if (!app) {
    return NextResponse.json(
      { error: `${label} is not set up for this organization yet.` },
      { status: 503 }
    );
  }

  const state = randomUUID();
  await getDataStore().pendingSignins.create({
    id: randomUUID(),
    state,
    nonce: randomUUID(),
    subject: access.subject,
    provider: PROVIDER_OF_PRODUCT[account.product],
    scopes: app.scopes,
    connectorKey: pendingKeyOf(account.id),
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });

  const authUrl = new URL('https://auth.atlassian.com/authorize');
  authUrl.searchParams.append('audience', 'api.atlassian.com');
  authUrl.searchParams.append('client_id', app.clientId);
  authUrl.searchParams.append('redirect_uri', app.redirectUri);
  authUrl.searchParams.append('response_type', 'code');
  authUrl.searchParams.append('scope', app.scopes);
  authUrl.searchParams.append('state', state);
  authUrl.searchParams.append('prompt', 'consent');

  logger.info(
    '{actor} is being sent to {product} to sign in the service account of the organization’s account "{account}"',
    {
      component: 'api/admin/organization-accounts',
      ...who(access),
      accountId: account.id,
      account: account.name,
      product: label,
    }
  );
  return redirectToConsent(authUrl, state);
}
