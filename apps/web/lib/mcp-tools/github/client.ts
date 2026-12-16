/**
 * invariant: each call resolves its own access fresh from the grant. The
 * token lives in the delegate worker (docs/delegate-key-design.md), whose
 * fetcher attaches it, refreshes it when due and retries a 401.
 *
 * vendor: list endpoints answer a bare JSON array (or, for search, {items,
 * total_count}), and pagination is a `Link` response header (rel="next"),
 * not a body field, so `hasMore` here reads that header.
 *
 * vendor: a file's raw content needs the `application/vnd.github.raw+json`
 * Accept header (otherwise GitHub answers base64-in-JSON), and a diff needs
 * `application/vnd.github.v3.diff`. Both go through ghRawText's `accept`
 * parameter.
 */

import { GITHUB, readGitHubMetadata } from '@renkei/provider-grants';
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
 * why: a deployment may point this elsewhere (GITHUB_API_BASE_URL). The
 * browser suite runs the app against a stand-in that answers the few
 * endpoints the Code pages read. The delegate only forwards to GitHub's own
 * hosts, so a stand-in needs a delegate that allows it too.
 */
export const GITHUB_API_BASE =
  process.env.GITHUB_API_BASE_URL?.replace(/\/+$/, '') || 'https://api.github.com';

export interface GitHubAccess {
  auth: AuthedFetch;
  /** vendor: the numeric id is GitHub's durable identity key. */
  accountId: string;

  login: string;
}

export async function resolveGitHubAccess(
  context: Pick<MCPToolContext, 'subject' | 'origin'>
): Promise<GitHubAccess | string> {
  if (!context.subject) return 'No signed-in subject on this MCP session.';

  // why: by subject, so the delegate picks the person's grant on this
  // provider, the way the row lookup here used to (newest wins on a reconnect).
  const ref = { provider: GITHUB, subject: context.subject };
  const described = await delegateGrants().describe(ref);
  if (!described.ok) {
    return described.err.type === 'GRANT_UNREADABLE' || described.err.type === 'DELEGATE_ERROR'
      ? 'Could not read the GitHub grant.'
      : grantRefusalText(described.err.type, 'GitHub');
  }

  return {
    auth: grantFetch(ref),
    accountId: described.val.accountId,
    login: readGitHubMetadata(described.val.metadata).login,
  };
}

type GitHubLogScope = CallerContext;

/** why: enough to diagnose, bounded against megabyte payloads. */
function truncateForLog(text: string): string {
  return text.length > 1300 ? `${text.slice(0, 1300)}… (${text.length} chars total)` : text;
}

/**
 * invariant: the Response comes back as-is, ok or not. The shared
 * `describeGitHubFailure` renders a non-2xx answer for the model; only an
 * unreachable host becomes a local error string here.
 */
export async function githubRequest(
  scope: GitHubLogScope,
  access: GitHubAccess,
  pathAndQuery: string,
  init?: {
    method?: string;
    json?: unknown;
    accept?: string;
    /** security: the body carries a variable's value, so a failure is logged without it. */
    withholdBody?: boolean;
  }
): Promise<{ ok: true; response: Response } | { ok: false; error: string }> {
  const jsonBody = init?.json !== undefined ? JSON.stringify(init.json) : undefined;
  let response: Response;
  try {
    // why: no Authorization here: the fetcher's owner (the delegate) attaches it.
    response = await access.auth(`${GITHUB_API_BASE}${pathAndQuery}`, {
      method: init?.method ?? 'GET',
      headers: {
        Accept: init?.accept ?? 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(jsonBody !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(jsonBody !== undefined ? { body: jsonBody } : {}),
      signal: timeoutSignal(undefined, REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = isTimeoutError(error);
    logger.warn(
      "{caller}'s {method} {path} did not reach GitHub ({why}); the tool reported it as unreachable",
      {
        component: 'github/fetch',
        ...(await callerAttrs(scope)),
        path: pathAndQuery,
        method: init?.method ?? 'GET',
        timedOut,
        why: timedOut ? 'timed out' : 'connection failed',
      }
    );
    return {
      ok: false,
      error: timedOut
        ? `api.github.com timed out after ${REQUEST_TIMEOUT_MS}ms`
        : 'Could not reach api.github.com',
    };
  }
  const refusal = delegateRefusal(response);
  if (refusal) {
    // why: the delegate's own refusal never reached GitHub, so these are the
    // resolver's words, not a GitHub status.
    logger.warn(
      "the delegate refused {caller}'s GitHub call ({refusal}) before it reached GitHub; {path} was not made",
      {
        component: 'github/fetch',
        ...(await callerAttrs(scope)),
        path: pathAndQuery,
        refusal,
      }
    );
    return { ok: false, error: grantRefusalText(refusal, 'GitHub') };
  }
  if (!response.ok) {
    const responseBody = await response
      .clone()
      .text()
      .catch(() => '');
    logger.warn("GitHub answered {status} to {caller}'s {method} {path}", {
      component: 'github/fetch',
      ...(await callerAttrs(scope)),
      path: pathAndQuery,
      method: init?.method ?? 'GET',
      status: response.status,
      // security: which grant the call rode on, never its bytes.
      grantKey: access.auth.grantKey,
      // security: a call that carries a variable's value says so: neither it nor the
      // host's answer to it (which may quote it) is written down, wrapped or not.
      requestBody: init?.withholdBody
        ? 'withheld: it carries a variable’s value'
        : jsonBody === undefined
          ? undefined
          : secure(truncateForLog(jsonBody)),
      responseBody: init?.withholdBody
        ? 'withheld: it carries a variable’s value'
        : responseBody
          ? secure(truncateForLog(responseBody))
          : undefined,
    });
  }
  return { ok: true, response };
}

/**
 * vendor: most endpoints answer an error with {"message": "…",
 * "documentation_url": "…"}; where there is none, the status line is
 * explained instead.
 */
export async function describeGitHubFailure(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  const record = rec(body);
  const message = str(record.message);
  if (response.status === 401) {
    return (
      `GitHub API 401: ${message || 'Bad credentials'} — reconnect GitHub on the ` +
      `Connectors page.`
    );
  }
  if (response.status === 403 && /rate limit/i.test(message)) {
    return `GitHub is rate limiting (403): ${message}. Try again shortly.`;
  }
  if (response.status === 403) {
    return (
      `GitHub API 403: ${message || 'Forbidden'} — the GitHub App likely lacks the needed ` +
      `permission, or your account lacks access to this repository/organization. An admin ` +
      `can widen the App's permissions on github.com/settings/apps (or the org's copy of it); ` +
      `reconnect afterwards.`
    );
  }
  if (response.status === 404) {
    return (
      `GitHub API 404: ${message || 'Not Found'} — either the owner/repository/id in the ` +
      `request does not exist, or Renkei's GitHub App is not installed on it (or was not ` +
      `granted access to that repository at install time).`
    );
  }
  if (message) return `GitHub API ${response.status}: ${message}`;
  if (response.status === 422)
    return 'GitHub could not process this request (422) — check the arguments.';
  return `GitHub API answered ${response.status}`;
}

// why: type-only, to keep the runtime import graph acyclic: github-auth.ts
// imports this module's functions; this module only names its interface.
import type { GitHubAuth } from './github-auth';

function hasNextPage(response: Response): boolean {
  return /<[^>]+>;\s*rel="next"/.test(response.headers.get('link') ?? '');
}

/**
 * why: `hasMore` reads the Link header here so callers don't each re-parse
 * it. A non-2xx, a local denial or GitHub's own answer, becomes the
 * rendered error string.
 */
export async function ghJson(
  auth: GitHubAuth,
  requiredScopes: readonly string[],
  pathAndQuery: string,
  init?: { method?: string; json?: unknown; withholdBody?: boolean }
): Promise<{ ok: true; body: unknown; hasMore: boolean } | { ok: false; error: string }> {
  const response = await auth.fetch(requiredScopes, pathAndQuery, init);
  if (!response.ok) return { ok: false, error: await describeGitHubFailure(response) };
  const hasMore = hasNextPage(response);
  const text = await response.text().catch(() => '');
  if (!text) return { ok: true, body: null, hasMore };
  try {
    return { ok: true, body: JSON.parse(text), hasMore };
  } catch {
    return { ok: false, error: 'Malformed GitHub API response' };
  }
}

export async function ghRawText(
  auth: GitHubAuth,
  requiredScopes: readonly string[],
  pathAndQuery: string,
  accept: string
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const response = await auth.fetch(requiredScopes, pathAndQuery, { accept });
  if (!response.ok) return { ok: false, error: await describeGitHubFailure(response) };
  return { ok: true, text: await response.text().catch(() => '') };
}

export function arr(body: unknown): Record<string, unknown>[] {
  return Array.isArray(body)
    ? body.filter(
        (item): item is Record<string, unknown> => typeof item === 'object' && item !== null
      )
    : [];
}

/** why: said out loud so a truncated list is never silent. */
export function moreLine(hasMore: boolean, hint: string): string {
  return hasMore ? `\n\nMore exist — ${hint}` : '';
}

export function textResult(value: string) {
  return { content: [{ type: 'text' as const, text: value }] };
}

export function errText(value: string) {
  return { content: [{ type: 'text' as const, text: value }], isError: true };
}

export function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** why: counts and ids are numbers, not strings; str() would silently return ''. */
export function num(value: unknown): string {
  return typeof value === 'number' ? String(value) : '';
}

export function rec(value: unknown): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

export function repoUrl(owner: string, repo: string): string {
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

export function prUrl(owner: string, repo: string, number: string | number): string {
  return `${repoUrl(owner, repo)}/pull/${number}`;
}

export function runUrl(owner: string, repo: string, runId: string | number): string {
  return `${repoUrl(owner, repo)}/actions/runs/${runId}`;
}
