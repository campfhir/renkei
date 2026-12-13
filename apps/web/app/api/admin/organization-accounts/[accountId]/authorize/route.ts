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

import { createHash, randomBytes, randomUUID } from 'node:crypto';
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
import { getMicrosoftApp } from '@/lib/microsoft-app';
import { MICROSOFT_REQUIRED_SCOPES } from '@/lib/microsoft-scopes';
import { getSalesforceConnector } from '@/lib/salesforce-app';
import { SALESFORCE_CRM_KIND } from '@/lib/salesforce-kinds';
import { SALESFORCE_OAUTH_SCOPES } from '@/lib/salesforce-scopes';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import { PROVIDER_OF_PRODUCT, pendingKeyOf } from '@/lib/organization-accounts/accounts';
import {
  PRODUCT_LABELS,
  sharepointAccountScopes,
  type OrganizationAccountCeiling,
  type OrganizationAccountProduct,
} from '@/lib/organization-accounts/rules';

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
  if (account.product === 'salesforce') {
    return salesforceSignIn(account.id, account.connectorKey, access.subject, origin.val);
  }
  if (account.product === 'sharepoint') {
    return sharepointSignIn(account.id, account.ceiling, access.subject, origin.val);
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

/**
 * The same for an account of a Salesforce org: that org's own consent
 * page, with PKCE as a person's connect to it has
 * (lib/salesforce-connect-authorize.ts). The account is offered every
 * capability the org's connector allows; its ceiling narrows them again
 * where it is used.
 */
async function salesforceSignIn(
  accountId: string,
  org: string | null,
  adminSubject: string,
  origin: string
): Promise<NextResponse> {
  const connector = org ? await getSalesforceConnector(origin, org, SALESFORCE_CRM_KIND) : null;
  if (!connector) {
    return NextResponse.json(
      { error: 'That Salesforce org is not set up, or is switched off.' },
      { status: 503 }
    );
  }
  const codeVerifier = randomBytes(32).toString('base64url');
  const state = randomUUID();
  await getDataStore().pendingSignins.create({
    id: randomUUID(),
    state,
    nonce: randomUUID(),
    subject: adminSubject,
    provider: SALESFORCE_CRM_KIND.provider,
    connectorKey: pendingKeyOf(accountId),
    scopes: connector.ceiling.join(' '),
    codeVerifier,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });

  const authUrl = new URL(`${connector.myDomain}/services/oauth2/authorize`);
  authUrl.searchParams.append('response_type', 'code');
  authUrl.searchParams.append('client_id', connector.clientId);
  authUrl.searchParams.append('redirect_uri', connector.redirectUri);
  authUrl.searchParams.append('scope', SALESFORCE_OAUTH_SCOPES);
  authUrl.searchParams.append('state', state);
  authUrl.searchParams.append(
    'code_challenge',
    createHash('sha256').update(codeVerifier).digest('base64url')
  );
  authUrl.searchParams.append('code_challenge_method', 'S256');
  // Ask for the login page even when the admin is signed in to the org:
  // the point is to sign in as the service account, not as themselves.
  authUrl.searchParams.append('prompt', 'login');
  return redirectToConsent(authUrl, state);
}

/**
 * The same for a SharePoint account: the organization's Microsoft app,
 * asking for SharePoint's scopes alone and no more of them than the
 * account's ceiling (rules.ts, `sharepointAccountScopes`), so the
 * organization's Microsoft sign-in is never a way into anybody's mail or
 * files. Microsoft is asked for its sign-in page even when the admin is
 * signed in, so that they sign in as the service account.
 */
async function sharepointSignIn(
  accountId: string,
  ceiling: OrganizationAccountCeiling,
  adminSubject: string,
  origin: string
): Promise<NextResponse> {
  const app = await getMicrosoftApp(origin);
  const sites = app ? sharepointAccountScopes(ceiling, app.scopes.split(/\s+/)) : [];
  if (!app || sites.length === 0) {
    return NextResponse.json(
      { error: 'The organization’s Microsoft app is not set up for SharePoint yet.' },
      { status: 503 }
    );
  }
  const scopes = [...MICROSOFT_REQUIRED_SCOPES, ...sites].join(' ');
  const state = randomUUID();
  await getDataStore().pendingSignins.create({
    id: randomUUID(),
    state,
    nonce: randomUUID(),
    subject: adminSubject,
    provider: PROVIDER_OF_PRODUCT.sharepoint,
    scopes,
    connectorKey: pendingKeyOf(accountId),
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });

  const authUrl = new URL(
    `https://login.microsoftonline.com/${encodeURIComponent(app.directoryTenantId)}/oauth2/v2.0/authorize`
  );
  authUrl.searchParams.append('client_id', app.clientId);
  authUrl.searchParams.append('redirect_uri', app.redirectUri);
  authUrl.searchParams.append('response_type', 'code');
  authUrl.searchParams.append('response_mode', 'query');
  authUrl.searchParams.append('scope', scopes);
  authUrl.searchParams.append('state', state);
  authUrl.searchParams.append('prompt', 'login');
  return redirectToConsent(authUrl, state);
}
