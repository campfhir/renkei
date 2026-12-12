/**
 * Jira administration REST client, over the caller's own delegated grant on
 * the fifth Atlassian app ("Renkei Jira Admin", classic scopes — see
 * lib/atlassian-scopes.ts for why it is its own app).
 *
 * Confluence's pattern (../confluence/client.ts), not Jira's: every tool
 * call resolves its access fresh from the grant, so a disconnect or a
 * lapsed grant surfaces as a plain sentence — and the admin grant never
 * rides the Jira app's context fields. The token itself lives in the
 * delegate worker (docs/delegate-key-design.md): the `auth` fetcher here
 * attaches it, refreshes it when due and retries a 401.
 *
 * Everything lives on the Jira platform gateway,
 * api.atlassian.com/ex/jira/{cloudId}: configuration under /rest/api/3, the
 * Plans API under /rest/api/3/plans, and (a later stage) the Forms API under
 * /forms.
 */

import { ATLASSIAN_ADMIN, readAtlassianMetadata } from '@renkei/provider-grants';
import { ATLASSIAN_GATEWAY } from '@renkei/connector-atlassian';
import {
  delegateGrants,
  delegateRefusal,
  grantFetch,
  type AuthedFetch,
} from '@renkei/delegate-client';
import { logger, secure } from '@/lib/logger';
import { callerAttrs, type CallerContext, type MCPToolContext } from '../common';
import { grantRefusalText } from '@/lib/grant-refusals';
import { REQUEST_TIMEOUT_MS, isTimeoutError, timeoutSignal } from '../fetch-guard';

/**
 * The Jira platform gateway, less the cloud id. A deployment may point it
 * elsewhere (JIRA_ADMIN_API_BASE_URL) — the browser suite runs the app
 * against a stand-in for the few option endpoints a change request applies,
 * the way BITBUCKET_API_BASE_URL serves the Code pages. Unset, it is the
 * gateway's own Jira segment, which ATLASSIAN_API_BASE_URL may move too.
 * The delegate only forwards to Atlassian's own hosts, so a stand-in needs
 * a delegate that allows it too.
 */
export const JIRA_ADMIN_API_BASE =
  process.env.JIRA_ADMIN_API_BASE_URL?.replace(/\/+$/, '') || `${ATLASSIAN_GATEWAY}/jira`;

export interface JiraAdminAccess {
  cloudId: string;
  /** The site's browser URL (https://x.atlassian.net), for links; may be empty. */
  siteUrl: string;
  accountId: string;
  /** The fetcher every call goes out through — the delegate's, for the caller's grant. */
  auth: AuthedFetch;
  /**
   * Which connection the fetcher is, for a refusal's wording — "Jira
   * Administration" unless set. The request type change runs its one
   * write on the Jira Service Management grant (jsm-access.ts), on this
   * same gateway.
   */
  label?: string;
  /**
   * Where the calls go, in place of the Jira gateway for this site — the
   * Automation API (automation-client.ts), whose base is its own.
   */
  baseUrl?: string;
  /**
   * The credential is the person's own Atlassian API token, not an app's
   * grant: a 401 means the token, not a scope.
   */
  apiToken?: boolean;
}

/**
 * The caller's Jira Admin grant as a fetcher, plus its site. Takes only who
 * is asking, so the apply route — a browser session, not an MCP call —
 * resolves the same grant the same way.
 */
export async function resolveJiraAdminAccess(
  context: Pick<MCPToolContext, 'subject' | 'origin'>
): Promise<JiraAdminAccess | string> {
  if (!context.subject) return 'No signed-in subject on this MCP session.';

  const ref = { provider: ATLASSIAN_ADMIN, subject: context.subject };
  const described = await delegateGrants().describe(ref);
  if (!described.ok) {
    if (described.err.type === 'NO_GRANT') {
      return (
        'Jira Administration is not connected. Connect it on the Connectors page (it is ' +
        'separate from Jira), then try again.'
      );
    }
    return described.err.type === 'GRANT_UNREADABLE' || described.err.type === 'DELEGATE_ERROR'
      ? 'Could not read the Jira Administration grant.'
      : grantRefusalText(described.err.type, 'Jira Administration');
  }

  const site = readAtlassianMetadata(described.val.metadata);
  if (!site.cloudId) {
    return 'The Jira Administration grant is missing its site id; reconnect on the Connectors page.';
  }

  return {
    cloudId: site.cloudId,
    siteUrl: site.siteUrl,
    accountId: described.val.accountId,
    auth: grantFetch(ref),
  };
}

/**
 * Jira's own reason, when its error body carries one — "The custom field
 * was not found." says more than any status code. At most two, so a
 * validation wall stays readable.
 */
function jiraReasons(body: unknown): string[] {
  const record = rec(body);
  const messages = Array.isArray(record.errorMessages)
    ? record.errorMessages.filter((m): m is string => typeof m === 'string' && m.length > 0)
    : [];
  const fieldErrors = Object.values(rec(record.errors)).filter(
    (m): m is string => typeof m === 'string' && m.length > 0
  );
  // The servicedeskapi says it in the singular.
  const single =
    typeof record.errorMessage === 'string' && record.errorMessage ? [record.errorMessage] : [];
  return [...messages, ...fieldErrors, ...single].slice(0, 2);
}

function describeStatus(
  status: number,
  reasons: string[],
  label: string,
  apiToken: boolean
): string {
  const why = reasons.length > 0 ? ` ${reasons.join(' ')}` : '';
  if (status === 401 && apiToken) {
    return (
      `Atlassian refused the ${label} (401): it may have been revoked or belong to another ` +
      `email. Save a new one on the Connectors page.${why}`
    );
  }
  if (status === 401) {
    return (
      `Jira refused the ${label} token (401). The app registration may be missing ` +
      `a scope this call needs; reconnect after an admin fixes it.${why}`
    );
  }
  if (status === 403) {
    return (
      'Jira refused (403): this needs Administer Jira, or Administer Projects for the space. ' +
      `jira_admin_check_access shows what the connected account holds.${why}`
    );
  }
  if (status === 404) return `Not found (404), or not visible to the connected account.${why}`;
  if (status === 429) return 'Jira is rate limiting (429); try again shortly.';
  return `Jira answered ${status}.${why}`;
}

/** Cap a logged body: enough to diagnose, bounded against megabyte payloads. */
function truncateForLog(text: string): string {
  return text.length > 1300 ? `${text.slice(0, 1300)}… (${text.length} chars total)` : text;
}

type JiraAdminLogScope = CallerContext;

export type JiraAdminResult =
  | { ok: true; body: unknown }
  /** `status` is Jira's answer when there was one; absent when Jira was unreachable. */
  | { ok: false; error: string; status?: number };

/** Headers a call adds — the servicedeskapi's experimental opt-in, say. */
export interface JiraAdminRequestOptions {
  headers?: Record<string, string>;
}

/** GET a path under the site's Jira gateway; any JSON shape comes back as `unknown`. */
export async function jiraAdminGet(
  scope: JiraAdminLogScope,
  access: JiraAdminAccess,
  pathAndQuery: string,
  options?: JiraAdminRequestOptions
): Promise<JiraAdminResult> {
  return jiraAdminRequest(scope, access, 'GET', pathAndQuery, undefined, options);
}

/**
 * Every record of a startAt-paged listing, page after page until Jira says
 * the last one came back — `truncated` when there were more than `maxPages`
 * pages, so a caller can say "and more" rather than pretend it saw all.
 */
export async function jiraAdminPages(
  scope: JiraAdminLogScope,
  access: JiraAdminAccess,
  pathAndQuery: string,
  maxPages = 10
): Promise<
  | { ok: true; values: Record<string, unknown>[]; truncated: boolean }
  | { ok: false; error: string; status?: number }
> {
  const values: Record<string, unknown>[] = [];
  const joiner = pathAndQuery.includes('?') ? '&' : '?';
  for (let page = 0; page < maxPages; page++) {
    const result = await jiraAdminGet(
      scope,
      access,
      `${pathAndQuery}${joiner}startAt=${page * PAGE_SIZE}&maxResults=${PAGE_SIZE}`
    );
    if (!result.ok) return result;
    const batch = records(result.body);
    values.push(...batch);
    if (rec(result.body).isLast !== false || batch.length === 0) {
      return { ok: true, values, truncated: false };
    }
  }
  return { ok: true, values, truncated: true };
}

const PAGE_SIZE = 100;

/**
 * POST or PUT a JSON body — or DELETE, with none. Only the change-request
 * executor (lib/jira-admin) calls this — no MCP tool writes to Jira
 * directly; a tool proposes, and a person applies from a signed-in session.
 * (A read that Jira only answers to POST, such as the bulk workflow scheme
 * read, comes through here too.)
 */
export async function jiraAdminSend(
  scope: JiraAdminLogScope,
  access: JiraAdminAccess,
  method: 'POST' | 'PUT' | 'DELETE',
  pathAndQuery: string,
  body: unknown,
  options?: JiraAdminRequestOptions
): Promise<JiraAdminResult> {
  return jiraAdminRequest(scope, access, method, pathAndQuery, body, options);
}

async function jiraAdminRequest(
  scope: JiraAdminLogScope,
  access: JiraAdminAccess,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  pathAndQuery: string,
  body?: unknown,
  options?: JiraAdminRequestOptions
): Promise<JiraAdminResult> {
  const label = access.label ?? 'Jira Administration';
  let response: Response;
  try {
    // No Authorization here: the fetcher's owner (the delegate) attaches it.
    response = await access.auth(
      `${access.baseUrl ?? `${JIRA_ADMIN_API_BASE}/${access.cloudId}`}${pathAndQuery}`,
      {
        method,
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(options?.headers ?? {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: timeoutSignal(undefined, REQUEST_TIMEOUT_MS),
      }
    );
  } catch (error) {
    const timedOut = isTimeoutError(error);
    logger.warn(
      "{caller}'s {method} {path} did not reach the Jira Administration API ({why}); the tool reported it as unreachable",
      {
        component: 'jira-admin/fetch',
        ...(await callerAttrs(scope)),
        method,
        path: pathAndQuery,
        timedOut,
        why: timedOut ? 'timed out' : 'connection failed',
      }
    );
    const reason = timedOut
      ? `api.atlassian.com timed out after ${REQUEST_TIMEOUT_MS}ms`
      : 'Could not reach api.atlassian.com';
    return {
      ok: false,
      // A write that timed out may still have landed; say so rather than
      // implying nothing happened.
      error:
        method === 'GET' || !timedOut
          ? reason
          : `${reason} — the change may still have gone through; check Jira before retrying.`,
    };
  }
  const refusal = delegateRefusal(response);
  if (refusal) {
    // The delegate's own refusal never reached Jira — the resolver's words,
    // not a Jira status.
    logger.warn(
      "the delegate refused {caller}'s Jira Administration call ({refusal}) before it reached Atlassian; {method} {path} was not made",
      {
        component: 'jira-admin/fetch',
        ...(await callerAttrs(scope)),
        method,
        path: pathAndQuery,
        refusal,
      }
    );
    return { ok: false, error: grantRefusalText(refusal, label) };
  }
  const text = await response.text().catch(() => '');
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON — the status decides what the caller hears.
  }
  if (!response.ok) {
    logger.warn("the Jira Administration API answered {status} to {caller}'s {method} {path}", {
      component: 'jira-admin/fetch',
      ...(await callerAttrs(scope)),
      method,
      path: pathAndQuery,
      status: response.status,
      responseBody: text ? secure(truncateForLog(text)) : undefined,
    });
    return {
      ok: false,
      error: describeStatus(response.status, jiraReasons(parsed), label, access.apiToken === true),
      status: response.status,
    };
  }
  return { ok: true, body: parsed };
}

export function textResult(value: string) {
  return { content: [{ type: 'text' as const, text: value }] };
}

export function errText(value: string) {
  return { content: [{ type: 'text' as const, text: value }], isError: true };
}

export function str(value: unknown): string {
  if (typeof value === 'string') return value;
  return typeof value === 'number' ? String(value) : '';
}

export function rec(value: unknown): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** The records in an array — a bare array body, or a paged body's `values`. */
export function records(value: unknown): Record<string, unknown>[] {
  const list = Array.isArray(value) ? value : rec(value).values;
  return Array.isArray(list)
    ? list.filter(
        (item): item is Record<string, unknown> => typeof item === 'object' && item !== null
      )
    : [];
}
