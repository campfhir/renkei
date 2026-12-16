/**
 * why: the shape follows outlook/index.ts's private helpers rather than
 * @renkei/connector-microsoft's graphRequest: MCP tools return
 * human-readable error strings to an LLM, not Result types, and they log
 * with the request context attached. Outlook is not migrated onto this in
 * the same change: it is 3000 lines with three test files pinned to its
 * internals, and that is a separate, test-covered move.
 *
 * invariant: access is resolved fresh on every call, never captured in a
 * handler closure. A tool registered at connect time may be invoked an hour
 * later, by which point the grant may have been revoked or reconnected.
 *
 * security: no token is read here (docs/delegate-key-design.md, "Phase 1 as
 * built"). The delegate worker holds the Microsoft grant, and what a caller
 * gets is an `AuthedFetch` that the delegate authenticates, refreshes and
 * retries once on a 401. The web process never sees an access token.
 */

import {
  GateTimeoutError,
  graphFetch,
  graphUrl,
  headersForLog,
  retryAfterSeconds,
} from '@renkei/connector-microsoft';
import { MICROSOFT } from '@renkei/provider-grants';
import { delegateGrants, grantFetch, type AuthedFetch } from '@renkei/delegate-client';
import { grantRefusalText, refusalTextOf } from '@/lib/grant-refusals';
import { logger, secure } from '@/lib/logger';
import { callerAttrs, type CallerContext } from '../common';
import { REQUEST_TIMEOUT_MS, UPLOAD_TIMEOUT_MS, isTimeoutError } from '../fetch-guard';

const LABEL = 'Microsoft';
/**
 * why: narrower than MCPToolContext, which satisfies it structurally, so the
 * tools pass themselves unchanged and a plain web route can call Graph
 * without inventing an Atlassian access token, a cloud id and a JQL limit
 * it has no use for. The connectors page manages the same watches the MCP
 * tools do, so it needs the same client, not a second one.
 */
export interface GraphCallContext extends CallerContext {
  /** invariant: the caller's OIDC subject, whose grant is used. */
  subject?: string;
  /**
   * why: no longer needed to reach Graph (the delegate refreshes the grant
   * itself), but an MCPToolContext carries it and callers still pass it, so
   * it stays accepted.
   */
  origin?: string;
}

export interface GraphAccess {
  auth: AuthedFetch;
  upn: string | null;
  /**
   * invariant: the Microsoft account whose grant `auth` rides on. A content
   * watch records it so the worker knows which grant to poll with, and
   * getting it from the same lookup that produced the fetcher is what keeps
   * the two from disagreeing.
   */
  accountId: string;
}

export type GraphResult =
  { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

export function describeStatus(status: number, retryAfter: number | null = null): string {
  const wait = retryAfter !== null ? ` Microsoft asks for a ${retryAfter}s pause first.` : '';
  if (status === 403) {
    return (
      'Graph refused (403) — the grant likely lacks the needed scope, or the Entra app is ' +
      'missing the delegated permission. Reconnect Microsoft after the admin fixes the app.'
    );
  }
  if (status === 404) return 'Not found (404) — it may have been moved, renamed or deleted.';
  if (status === 423) return 'The file is checked out or locked by someone else (423).';
  if (status === 429) return `Graph is rate limiting (429); try again shortly.${wait}`;
  if (status === 503) return `Graph is temporarily unavailable (503); try again shortly.${wait}`;
  if (status === 507) return 'The drive is out of storage (507).';
  return `Microsoft Graph answered ${status}`;
}

function describeFetchFailure(error: unknown, timeoutMs: number): string {
  if (isTimeoutError(error)) return `graph.microsoft.com timed out after ${timeoutMs}ms`;
  if (error instanceof GateTimeoutError) {
    return 'The mailbox is busy with other Renkei requests; try again in a moment.';
  }
  return 'Could not reach graph.microsoft.com';
}

function truncateForLog(text: string): string {
  return text.length > 1300 ? `${text.slice(0, 1300)}… (${text.length} chars total)` : text;
}

/**
 * invariant: a string is the failure, readable enough for a handler to hand
 * straight back to the model.
 */
export async function resolveGraphAccess(context: GraphCallContext): Promise<GraphAccess | string> {
  if (!context.subject) return 'No signed-in identity on this request.';
  return graphAccessOn({ provider: MICROSOFT, subject: context.subject });
}

/**
 * security: for a caller who has no SharePoint of their own and was let
 * through to one of the organization's Microsoft sign-ins.
 * lib/organization-accounts/connection.ts decides that, never this.
 */
export async function resolveOrganizationGraphAccess(
  context: GraphCallContext,
  accountId: string
): Promise<GraphAccess | string> {
  if (!context.subject) return 'No signed-in identity on this request.';
  return graphAccessOn({ provider: MICROSOFT, accountId });
}

async function graphAccessOn(
  grant: { provider: string; subject: string } | { provider: string; accountId: string }
): Promise<GraphAccess | string> {
  const described = await delegateGrants().describe(grant);
  if (!described.ok) return grantRefusalText(described.err.type, LABEL);

  return {
    auth: grantFetch(grant),
    upn: typeof described.val.metadata.upn === 'string' ? described.val.metadata.upn : null,
    accountId: described.val.accountId,
  };
}

async function graphCall(
  context: GraphCallContext,
  auth: AuthedFetch,
  method: string,
  pathAndQuery: string,
  json?: unknown,
  extraHeaders?: Record<string, string>
): Promise<GraphResult> {
  const url = graphUrl(pathAndQuery);
  let response: Response;
  try {
    response = await graphFetch(auth, url, {
      method,
      headers: {
        ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...extraHeaders,
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      lane: 'interactive',
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  } catch (error) {
    logger.warn(
      "{caller}'s {method} {path} did not reach Microsoft Graph ({why}); the tool reported it as unreachable: {error}",
      {
        component: 'graph/fetch',
        ...(await callerAttrs(context)),
        method,
        path: pathAndQuery,
        error: error instanceof Error ? error.message : String(error),
        timedOut: isTimeoutError(error),
        mailboxBusy: error instanceof GateTimeoutError,
        why:
          error instanceof GateTimeoutError
            ? 'the mailbox lane was busy'
            : isTimeoutError(error)
              ? 'timed out'
              : 'connection failed',
      }
    );
    return { ok: false, error: describeFetchFailure(error, REQUEST_TIMEOUT_MS) };
  }

  // why: the delegate answering for itself (no grant, revoked, refresh failed)
  // is not a Graph status, and the status words would mislead.
  const refused = refusalTextOf(response, LABEL);
  if (refused) return { ok: false, error: refused };

  const responseBody = await response.text().catch(() => '');
  if (!response.ok) {
    logger.warn("Microsoft Graph answered {status} to {caller}'s {method} {path}", {
      component: 'graph/fetch',
      ...(await callerAttrs(context)),
      path: pathAndQuery,
      method,
      status: response.status,
      responseHeaders: headersForLog(response.headers),
      responseBody: responseBody ? secure(truncateForLog(responseBody)) : undefined,
    });
    return {
      ok: false,
      error: describeStatus(response.status, retryAfterSeconds(response.headers)),
    };
  }

  // vendor: 202 (accepted, e.g. copy) and 204 (deleted) carry no body.
  if (!responseBody) return { ok: true, body: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(responseBody);
  } catch {
    return { ok: false, error: 'Malformed Graph API response' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: 'Malformed Graph API response' };
  }
  return { ok: true, body: { ...parsed } };
}

export const graphGet = (
  context: GraphCallContext,
  auth: AuthedFetch,
  path: string,
  headers?: Record<string, string>
): Promise<GraphResult> => graphCall(context, auth, 'GET', path, undefined, headers);

export const graphPost = (
  context: GraphCallContext,
  auth: AuthedFetch,
  path: string,
  json: unknown,
  headers?: Record<string, string>
): Promise<GraphResult> => graphCall(context, auth, 'POST', path, json, headers);

export const graphPatch = (
  context: GraphCallContext,
  auth: AuthedFetch,
  path: string,
  json: unknown
): Promise<GraphResult> => graphCall(context, auth, 'PATCH', path, json);

export const graphPut = (
  context: GraphCallContext,
  auth: AuthedFetch,
  path: string,
  json: unknown
): Promise<GraphResult> => graphCall(context, auth, 'PUT', path, json);

export const graphDelete = (
  context: GraphCallContext,
  auth: AuthedFetch,
  path: string
): Promise<GraphResult> => graphCall(context, auth, 'DELETE', path);

/** vendor: Graph wants the uploaded body unwrapped, not JSON. */
export async function graphPutContent(
  context: GraphCallContext,
  auth: AuthedFetch,
  pathAndQuery: string,
  bytes: Uint8Array,
  contentType: string
): Promise<GraphResult> {
  // why: copy into a view with a plain ArrayBuffer behind it. Passing `bytes`
  // straight through fails to typecheck (a Uint8Array may be backed by a
  // SharedArrayBuffer), and passing `bytes.buffer` would upload the whole
  // backing buffer, trailing garbage included, whenever the array is a
  // view into something larger. Uploads are size-capped, so the copy is cheap.
  const body = new Uint8Array(bytes.byteLength);
  body.set(bytes);

  let response: Response;
  try {
    response = await graphFetch(auth, pathAndQuery, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body,
      lane: 'interactive',
      timeoutMs: UPLOAD_TIMEOUT_MS,
    });
  } catch (error) {
    return { ok: false, error: describeFetchFailure(error, UPLOAD_TIMEOUT_MS) };
  }
  const refused = refusalTextOf(response, LABEL);
  if (refused) return { ok: false, error: refused };
  const responseBody = await response.text().catch(() => '');
  if (!response.ok) {
    logger.warn(
      "Microsoft Graph answered {status} to {caller}'s upload to {path}; nothing was uploaded",
      {
        component: 'graph/fetch',
        ...(await callerAttrs(context)),
        path: pathAndQuery,
        status: response.status,
        responseHeaders: headersForLog(response.headers),
        responseBody: responseBody ? secure(truncateForLog(responseBody)) : undefined,
      }
    );
    return {
      ok: false,
      error: describeStatus(response.status, retryAfterSeconds(response.headers)),
    };
  }
  try {
    const parsed: unknown = JSON.parse(responseBody);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return { ok: true, body: { ...parsed } };
    }
  } catch {
    // why: an empty or non-JSON 200 is still a successful upload.
  }
  return { ok: true, body: {} };
}

/**
 * vendor: some Graph resources answer a body that is not JSON, a OneNote page's HTML, say.
 */
export async function graphGetText(
  context: GraphCallContext,
  auth: AuthedFetch,
  pathAndQuery: string
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const url = graphUrl(pathAndQuery);
  let response: Response;
  try {
    response = await graphFetch(auth, url, { lane: 'interactive', timeoutMs: REQUEST_TIMEOUT_MS });
  } catch (error) {
    return { ok: false, error: describeFetchFailure(error, REQUEST_TIMEOUT_MS) };
  }
  const refused = refusalTextOf(response, LABEL);
  if (refused) return { ok: false, error: refused };
  const text = await response.text().catch(() => '');
  if (!response.ok) {
    logger.warn("Microsoft Graph answered {status} to {caller}'s {method} {path}", {
      component: 'graph/fetch',
      ...(await callerAttrs(context)),
      path: pathAndQuery,
      method: 'GET',
      status: response.status,
      responseHeaders: headersForLog(response.headers),
      responseBody: text ? secure(truncateForLog(text)) : undefined,
    });
    return {
      ok: false,
      error: describeStatus(response.status, retryAfterSeconds(response.headers)),
    };
  }
  return { ok: true, text };
}

/**
 * vendor: a OneNote page is created from HTML, a body that is not JSON. The
 * JSON verbs above always serialize their body, which is right for
 * everything else.
 */
export async function graphPostText(
  context: GraphCallContext,
  auth: AuthedFetch,
  pathAndQuery: string,
  body: string,
  contentType: string
): Promise<GraphResult> {
  const url = graphUrl(pathAndQuery);
  let response: Response;
  try {
    response = await graphFetch(auth, url, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body,
      lane: 'interactive',
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  } catch (error) {
    return { ok: false, error: describeFetchFailure(error, REQUEST_TIMEOUT_MS) };
  }
  const refused = refusalTextOf(response, LABEL);
  if (refused) return { ok: false, error: refused };
  const responseBody = await response.text().catch(() => '');
  if (!response.ok) {
    logger.warn("Microsoft Graph answered {status} to {caller}'s {method} {path}", {
      component: 'graph/fetch',
      ...(await callerAttrs(context)),
      path: pathAndQuery,
      method: 'POST',
      status: response.status,
      responseHeaders: headersForLog(response.headers),
      responseBody: responseBody ? secure(truncateForLog(responseBody)) : undefined,
    });
    return {
      ok: false,
      error: describeStatus(response.status, retryAfterSeconds(response.headers)),
    };
  }
  if (!responseBody) return { ok: true, body: {} };
  try {
    const parsed: unknown = JSON.parse(responseBody);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return { ok: true, body: { ...parsed } };
    }
  } catch {
    // why: a non-JSON 2xx is still a success; the caller sees an empty body.
  }
  return { ok: true, body: {} };
}

/**
 * vendor: Graph sometimes omits the `@microsoft.graph.downloadUrl`
 * annotation from item metadata (seen on items shared from another drive)
 * while `GET …/content` still redirects fine. So this catches that 302 by
 * hand as the fallback when the annotation is missing, the same dual path
 * @renkei/connector-microsoft's graphDownload takes to fetch bytes.
 */
export async function graphContentDownloadUrl(
  context: GraphCallContext,
  auth: AuthedFetch,
  driveId: string,
  itemId: string
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const path = `/drives/${driveId}/items/${itemId}/content`;
  let response: Response;
  try {
    // why: `redirect: 'manual'` reaches the delegate, which hands the 302 back
    // untouched instead of following it.
    response = await graphFetch(auth, path, {
      redirect: 'manual',
      lane: 'interactive',
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  } catch (error) {
    return { ok: false, error: describeFetchFailure(error, REQUEST_TIMEOUT_MS) };
  }
  const refused = refusalTextOf(response, LABEL);
  if (refused) return { ok: false, error: refused };
  const location = response.headers.get('location');
  if (response.status >= 300 && response.status < 400 && location) {
    return { ok: true, url: location };
  }
  logger.warn(
    "Microsoft Graph answered {status} without a download redirect to {caller}'s GET {path}; the file's download URL could not be found",
    {
      component: 'graph/fetch',
      ...(await callerAttrs(context)),
      path,
      status: response.status,
      responseHeaders: headersForLog(response.headers),
    }
  );
  return {
    ok: false,
    error: response.ok
      ? 'Graph offered no download redirect for this file.'
      : describeStatus(response.status),
  };
}

export function values(body: Record<string, unknown>): Record<string, unknown>[] {
  const list = body.value;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (entry): entry is Record<string, unknown> =>
      typeof entry === 'object' && entry !== null && !Array.isArray(entry)
  );
}

export function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function rec(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value } : {};
}

export function textResult(text: string): { content: { type: 'text'; text: string }[] } {
  return { content: [{ type: 'text', text }] };
}

export function errText(text: string): {
  content: { type: 'text'; text: string }[];
  isError: true;
} {
  return { content: [{ type: 'text', text }], isError: true };
}

export function byteSize(bytes: number | null): string {
  if (bytes === null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
