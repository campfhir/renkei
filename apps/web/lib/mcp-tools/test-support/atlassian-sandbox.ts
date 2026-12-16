/**
 * why: shared across `*.integration.test.ts` suites so each one owns only
 * its own fixture data, not a second copy of how to reach the site.
 *
 * why: Basic auth (email + API token), not OAuth 3LO. A script cannot
 * complete an interactive consent flow, so the 3LO path every production
 * tool uses is not available here at all.
 */

import type { JsmOpsAuth } from '../jira-service-management/ops-auth';
import type { JsmAuth } from '../jira-service-management/jsm-auth';
import type { JiraAuth } from '../jira/jira-auth';
import type { ConfluenceAuth } from '../confluence/confluence-auth';
import type { ConfluenceAccess } from '../confluence/client';
import { authedFetch } from '@renkei/delegate-client';
import { isRecord } from '@renkei/guards';

export interface SandboxCredentials {
  email: string;
  apiToken: string;
  /** example: https://sandbox-north-east-medical-services.atlassian.net */
  baseUrl: string;
}

/**
 * invariant: null when any required env var is absent, which is every
 * suite's cue to skip itself rather than fail. `pnpm test` must never need
 * these; only `pnpm test:integration`, run by someone who has populated
 * .env.development, does.
 */
export function sandboxCredentials(): SandboxCredentials | null {
  const email = process.env.TEST_JIRA_USER_NAME;
  const apiToken = process.env.TEST_JIRA_API_TOKEN;
  const baseUrl = process.env.TEST_JIRA_SANDBOX_API_BASE_URL;
  if (!email || !apiToken || !baseUrl) return null;
  return { email, apiToken, baseUrl };
}

function authHeader(creds: SandboxCredentials): string {
  return `Basic ${Buffer.from(`${creds.email}:${creds.apiToken}`).toString('base64')}`;
}

/**
 * why: resolved live rather than pinned as a constant. A re-provisioned
 * sandbox gets a new id, and a stale hardcoded one would fail in a way that
 * looks like the Ops API changed rather than the fixture going stale.
 */
export async function resolveCloudId(creds: SandboxCredentials): Promise<string> {
  const response = await fetch(`${creds.baseUrl}/_edge/tenant_info`);
  if (!response.ok) {
    throw new Error(`Could not resolve cloud id for ${creds.baseUrl}: HTTP ${response.status}`);
  }
  const body: unknown = await response.json().catch(() => null);
  const cloudId = isRecord(body) ? body.cloudId : undefined;
  if (typeof cloudId !== 'string' || !cloudId) {
    throw new Error(`${creds.baseUrl}/_edge/tenant_info returned no cloudId`);
  }
  return cloudId;
}

/**
 * why: the signed-in user is a participant every sandbox has, with no
 * dependency on any other identity existing on that site. An id copied from
 * production is one the sandbox has no reason to recognise.
 */
export async function resolveOwnAccountId(creds: SandboxCredentials): Promise<string> {
  const response = await fetch(`${creds.baseUrl}/rest/api/3/myself`, {
    headers: { Authorization: authHeader(creds), Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Could not resolve accountId on ${creds.baseUrl}: HTTP ${response.status}`);
  }
  const body: unknown = await response.json().catch(() => null);
  const accountId = isRecord(body) ? body.accountId : undefined;
  if (typeof accountId !== 'string' || !accountId) {
    throw new Error(`${creds.baseUrl}/rest/api/3/myself returned no accountId`);
  }
  return accountId;
}

/**
 * vendor: the OAuth gateway `oauthJsmOpsAuth` builds (`/ex/jira/{cloudId}/
 * jsm/ops/...`) accepts only a 3LO Bearer token and 401s Basic auth
 * outright, with nothing in the response to say the URL was the problem.
 * Basic auth only works against the Ops API's other base, the bare
 * `/jsm/ops/api/{cloudId}/...` path Forge integrations use.
 *
 * why: no scope enforcement. A personal token authenticates as a real
 * Atlassian user with that user's full standing, not a delegated OAuth
 * grant, so there is no narrower permission to check a call against.
 */
export function patJsmOpsAuth(creds: SandboxCredentials, cloudId: string): JsmOpsAuth {
  const base = `https://api.atlassian.com/jsm/ops/api/${cloudId}/v1`;
  return {
    kind: 'pat',
    async fetch(_requiredScopes, path, init) {
      return fetch(`${base}${path}`, {
        ...init,
        headers: {
          Authorization: authHeader(creds),
          Accept: 'application/json',
          ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
          ...init?.headers,
        },
      });
    },
  };
}

/**
 * vendor: unlike Ops, the gateway production's `oauthJsmAuth` builds
 * (`api.atlassian.com/ex/jira/{cloudId}`) accepts Basic auth (confirmed
 * against the sandbox: 200 on both the gateway and the bare site). A
 * personal token does not work as a Bearer token here (401).
 *
 * why: `jiraFetch` (../common.ts) always sends `Bearer ${token}`, so this
 * bypasses it rather than make it carry a header it was not built for.
 *
 * why: no scope enforcement, for the reason given at `patJsmOpsAuth`.
 */
export function patJsmAuth(creds: SandboxCredentials, cloudId: string): JsmAuth {
  const base = `https://api.atlassian.com/ex/jira/${cloudId}`;
  return {
    kind: 'pat',
    async fetch(_requiredScopes, path, init) {
      return fetch(`${base}${path}`, {
        ...init,
        headers: {
          Authorization: authHeader(creds),
          Accept: 'application/json',
          ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
          ...init?.headers,
        },
      });
    },
  };
}

/**
 * vendor: plain Jira and classic JSM sit behind the identical gateway, so
 * the Basic auth confirmed for `patJsmAuth` holds here too.
 *
 * why: no scope enforcement, for the reason given at `patJsmOpsAuth`.
 */
export function patJiraAuth(creds: SandboxCredentials, cloudId: string): JiraAuth {
  const base = `https://api.atlassian.com/ex/jira/${cloudId}`;
  return {
    kind: 'pat',
    async fetch(_requiredScopes, path, init) {
      return fetch(`${base}${path}`, {
        ...init,
        headers: {
          Authorization: authHeader(creds),
          Accept: 'application/json',
          ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
          ...init?.headers,
        },
      });
    },
  };
}

/**
 * vendor: unlike Ops, Confluence's Basic auth works against both the bare
 * `/wiki/api/v2/...` path and the `/ex/confluence/{cloudId}/wiki/...`
 * gateway (confirmed against the sandbox), so client.ts's gateway URL needs
 * no swapping. A personal token does not work as a Bearer token (404 on
 * both paths).
 *
 * why: that is the reason ConfluenceAccess carries a fetcher (`auth`) that
 * sets its own header, rather than client.ts hardcoding one.
 *
 * why: no scope enforcement, for the reason given at `patJsmOpsAuth`.
 */
export function patConfluenceAuth(
  creds: SandboxCredentials,
  cloudId: string,
  accountId: string
): ConfluenceAuth {
  const access: ConfluenceAccess = {
    auth: authedFetch(
      (url, init) =>
        fetch(url, { ...init, headers: { ...init?.headers, Authorization: authHeader(creds) } }),
      `pat:confluence:${accountId}`
    ),
    cloudId,
    accountId,
  };
  return {
    kind: 'pat',
    resolve: async () => access,
  };
}
