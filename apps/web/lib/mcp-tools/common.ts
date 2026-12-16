import { z } from 'zod';
import { delegateRefusal, type AuthedFetch } from '@renkei/delegate-client';
import { logger, secure } from '@/lib/logger';
import { grantRefusalText } from '@/lib/grant-refusals';
import {
  REQUEST_TIMEOUT_MS,
  UPLOAD_TIMEOUT_MS,
  isTimeoutError,
  timeoutSignal,
} from './fetch-guard';
import { isRecord } from '@renkei/guards';
import {
  actorFields,
  actorFrom,
  agentFields,
  describeAccountActor,
  describeActor,
  type Actor,
  type ActorFields,
  type AgentActor,
  type AgentFields,
} from '@renkei/db';

export interface MCPToolContext {
  accountId: string;
  /**
   * vendor: the bare site domain (https://your-domain.atlassian.net) is for
   * browser links only: `/browse/...`, boards, the JSM portal. OAuth 2.0
   * (3LO) bearer tokens are not accepted here; use apiBaseUrl for anything
   * under /rest.
   */
  siteUrl: string;
  /**
   * vendor: the API gateway base
   * (https://api.atlassian.com/ex/jira/{cloudId}). Every REST call must go
   * through this; 3LO tokens are rejected on the bare site domain.
   */
  apiBaseUrl: string;
  /**
   * vendor: kept on its own for APIs that embed the cloud id differently than
   * apiBaseUrl does. JSM Operations lives at
   * api.atlassian.com/ex/jira/{cloudId}/jsm/ops/api/v1.
   */
  cloudId?: string;
  /**
   * invariant: the caller's Jira grant as a fetcher
   * (docs/delegate-key-design.md): the delegate worker holds the token,
   * attaches it, refreshes it when due and retries once on a 401. Null when
   * the caller has no Jira grant, and in the tool catalog's enumeration-only
   * context, where nothing may reach Atlassian.
   */
  jiraAuth: AuthedFetch | null;
  maxJqlResults: number;
  /**
   * why: the public origin of this deployment (https://mcp.example.com), for
   * links the user must be able to open. The internal request URL behind a
   * reverse proxy is not reachable from outside.
   */
  origin?: string;
  /** invariant: the org limit for attachment uploads, from org settings. */
  maxAttachmentBytes?: number;
  /**
   * security: the caller's recorded email (identity spine), which the
   * knowledge gate verifies provider access against. Absent means the gates
   * fail closed.
   */
  userEmail?: string;
  /**
   * invariant: the caller's OIDC subject, the key for grants that are looked
   * up per call rather than resolved into the context (the WebEx user grant).
   */
  subject?: string;
  /**
   * invariant: the scopes the caller's Atlassian grant actually carries. Tool
   * registration filters on these; undefined (pre-recording grants) means no
   * filtering.
   */
  grantedScopes?: string[];
  /** invariant: the same, for the caller's WebEx user grant when one exists. */
  webexScopes?: string[];
  /** invariant: the same, for the caller's Microsoft grant when one exists. */
  graphScopes?: string[];
  /**
   * invariant: the same, for the caller's Zoom grant, but computed as
   * requested ∩ granted (or bare requested when granted is unknown).
   *
   * vendor: Zoom tokens always carry the Marketplace app's full scope set, so
   * bare granted would erase the user's narrowing.
   */
  zoomScopes?: string[];
  /**
   * invariant: the caller's grant on the second Atlassian app ("Renkei JSM":
   * JSM + Ops scopes), when connected. JSM/Ops tools run on THIS grant;
   * absent, they fall back to the main grant, the pre-split single-app shape.
   */
  jsmGrant?: {
    /** invariant: null in the enumeration-only catalog context. */
    auth: AuthedFetch | null;
    cloudId: string;
    accountId: string;
    scopes?: string[];
  };
  /**
   * why: unlike jsmGrant above, Confluence tools don't reuse Jira's
   * apiBaseUrl/jiraAuth context fields. Confluence is a different product
   * with its own gateway path, so each tool resolves its own access fresh per
   * call (as Outlook, WebEx and Zoom do). Only the scopes of the caller's
   * grant on the third Atlassian app ("Renkei Confluence") are needed on the
   * context, for the registration-time gate.
   */
  confluenceScopes?: string[];
  /**
   * invariant: the organization account Confluence calls go out on, by its
   * provider account id, when the caller has not connected Confluence
   * themselves (lib/organization-accounts/connection.ts). Absent means the
   * caller's own.
   */
  confluenceOrganizationAccountId?: string;
  /**
   * invariant: the scopes SharePoint's tools are gated on, when they are not
   * the caller's own Microsoft grant's: an organization account's, narrowed
   * to SharePoint and its ceiling. Absent means `graphScopes`.
   */
  sharepointScopes?: string[];
  /**
   * invariant: the organization account SharePoint calls go out on, by the
   * service account's Microsoft id, when the caller has no SharePoint of
   * their own (lib/organization-accounts/connection.ts). Absent means the
   * caller's own.
   */
  sharepointOrganizationAccountId?: string;
  /**
   * invariant: who a shared bot's task is for, when not `subject` (a run
   * token's `askedBy`). A tool that resolves its connection per call reads it
   * to choose among the organization's accounts.
   */
  askedBy?: string | null;
  /**
   * invariant: the same, for the caller's grant on the fourth Atlassian app
   * ("Renkei Bitbucket"), computed as requested ∩ granted (or bare requested
   * when granted is unknown), the Zoom arrangement.
   *
   * vendor: Bitbucket fixes scopes on the OAuth consumer, so the token always
   * carries the consumer's full set and bare granted would erase the user's
   * narrowing.
   */
  bitbucketScopes?: string[];
  /**
   * invariant: the same, for the caller's grant on Renkei's GitHub App,
   * computed as requested ∩ granted (or bare requested when granted is
   * unknown), the same Bitbucket/Zoom arrangement.
   *
   * vendor: a GitHub App's real permissions are fixed on the App's
   * registration, not requested per authorize call, so bare granted would
   * erase the user's narrowing.
   */
  githubScopes?: string[];
  /**
   * invariant: the same, for the caller's grant on the fifth Atlassian app
   * ("Renkei Jira Admin"): its CLASSIC scopes, for the registration-time
   * gate. The jira_admin_ tools resolve their token fresh per call, as
   * Confluence's do (jira-admin/client.ts), rather than riding Jira's context
   * fields.
   */
  jiraAdminScopes?: string[];
  /**
   * invariant: whether the caller has saved an Atlassian API token beside
   * that grant, the Automation API's only key
   * (jira-admin/automation-client.ts). The automation tools register only
   * when so.
   */
  jiraAdminTokenAvailable?: boolean;
  /**
   * invariant: the same, for the caller's grant on the Entra Developer app
   * registration, the SECOND Entra app with its own grant (ENTRA_DEVELOPER):
   * its delegated Graph scopes, for the registration-time gate. The entra_
   * tools resolve their token fresh per call (entra-developer/client.ts),
   * never from the Microsoft 365 grant's graphScopes.
   */
  entraDeveloperScopes?: string[];
  /**
   * invariant: the same, for the caller's grant on the Microsoft Fabric app
   * registration, a THIRD Entra app (FABRIC), whose token is for Fabric's API
   * alone: its delegated Fabric scopes as the token names them (short, no
   * resource prefix), for the registration-time gate in fabric/index.ts.
   */
  fabricScopes?: string[];
  /**
   * invariant: the same, for the caller's grant on the Power BI app
   * registration, a FOURTH Entra app (POWERBI), whose token is for Power BI's
   * API alone: its delegated scopes as the token names them (short), for the
   * registration-time gate in powerbi/index.ts.
   */
  powerbiScopes?: string[];
  /**
   * invariant: the same, for the caller's Salesforce grant: Renkei's own
   * capabilities the person chose (lib/salesforce-scopes.ts). Absent means no
   * Salesforce tools, never "everything".
   *
   * vendor: Salesforce's `api` scope cannot tell a read from a delete, so
   * this is the registration-time narrowing.
   */
  salesforceScopes?: string[];
  /**
   * invariant: Renkei's capabilities across the caller's Salesforce admin
   * connections.
   */
  salesforceAdminScopes?: string[];
  /**
   * security: present when the caller is an agent run (an agent-runner token,
   * migration 040). `subject`/`userEmail` still name the run OWNER, and every
   * gate applies as if the owner called. This only says an agent is doing the
   * calling, so tools can stamp provenance (authoredBy, created_by) without
   * loosening any owner-scoped check.
   */
  agent?: { agentId: string };
  /**
   * invariant: the caller described for log lines (docs/logging.md): the
   * person whose subject and grants this call runs on, the run OWNER when an
   * agent is calling. Resolved once where the context is built;
   * `callerFields` falls back to the subject and the cached display name when
   * it is absent.
   */
  actor?: Actor;
  /** invariant: set when `agent` is set, with the agent's owner described. */
  agentActor?: AgentActor;
  /**
   * security: the sandbox scratch space this caller stages in and reads from
   * (migration 169). A chat turn's token names its chat (`chat:<id>`) or its
   * code space (`space:<id>`), so one chat never lists another's files.
   * Absent means the person's own scratch space ('').
   */
  sandboxScope?: string;
  /**
   * security: the only servers and orgs this caller's token may reach, by
   * connector key (`mirth:<id>`, `salesforce:<org>`; migration 215): an agent
   * or a chat given some of them. Absent means every one the person can
   * reach.
   */
  connectorInstances?: readonly string[];
  /**
   * invariant: the caller's renkei roles (migration 091), carried onto their
   * MCP token from the browser session that authorized it; see
   * lib/mcp-token.ts's AccessTokenRecord. Empty for tokens issued before this
   * migration or for an 'agent' token.
   *
   * why: registration-time role gating (which tools even appear) goes through
   * withCapabilityGate's requiredRole instead; this is for a handler that
   * needs to branch on role within an already-registered tool's own logic.
   */
  roles?: string[];
}

/**
 * vendor: Jira project keys are uppercase alphanumeric; the numeric suffix is
 * the issue number.
 *
 * security: validating here keeps a crafted key from being interpolated into
 * a path.
 */
export const issueKeySchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]*-\d+$/, 'must look like PROJ-123 (uppercase project key, dash, number)');

export const projectKeySchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]*$/, 'must be an uppercase project key, e.g. SCRUM');

const KEYWORD_MAX_CHARS = 60;
const MAX_KEYWORDS = 20;

/**
 * why: a model asked for "keywords" sometimes writes one comma-separated
 * string instead of a JSON array, the same shape mismatch `arrayValue` in
 * jira/field-schema.ts normalizes for Jira's multi-value fields. Left
 * unhandled, that string reaches the array schema as the wrong top-level
 * type. Splitting a string into members before the array schema sees it
 * accepts what the model actually sent.
 *
 * vendor: zod's `.max()` on the array also evaluates against the string's own
 * `.length` (a real quirk, not a typo) and reports a second, misleading "<=20
 * characters" issue alongside the type one.
 */
export function keywordsFieldSchema(description: string) {
  return z
    .preprocess(
      (value) =>
        typeof value === 'string'
          ? value
              .split(',')
              .map((part) => part.trim())
              .filter(Boolean)
          : value,
      z.array(z.string().min(1).max(KEYWORD_MAX_CHARS)).max(MAX_KEYWORDS).optional()
    )
    .describe(description);
}

export interface MCPToolResult {
  type: 'text' | 'image' | 'resource';
  text?: string;
  url?: string;
  data?: string;
  mimeType?: string;
}

export function ok(text: string): MCPToolResult {
  return { type: 'text', text };
}

export function okWithLink(text: string, url: string): MCPToolResult {
  return { type: 'text', text: `${text}\n\n[Open in Jira](${url})` };
}

export function toolError(text: string): MCPToolResult {
  return { type: 'text', text };
}

/**
 * why: nudges the calling model toward a more scannable reply (a table, a
 * card, a grouped layout, whatever fits the data) than echoing this flat text
 * back verbatim, without dictating what that looks like. Cheap to add, easy
 * to ignore when a flat list is already right (a couple of results, or the
 * user asked for raw output). Shared so every connector (Jira, JSM, WebEx,
 * Zoom, Outlook) phrases it the same way;
 * `apps/web/lib/mcp-tools/outlook/index.ts` is the pattern this generalized
 * from.
 */
export function withPresentationHint(body: string, suggestion: string): string {
  return `${body}\n\n(Presentation hint: ${suggestion})`;
}

export function issueUrl(siteUrl: string, issueKey: string): string {
  return `${siteUrl}/browse/${issueKey}`;
}

export function sprintUrl(siteUrl: string, boardId: string | number): string {
  return `${siteUrl}/software/projects/SCRUM/boards/${boardId}`;
}

export function requestUrl(siteUrl: string, requestKey: string): string {
  return `${siteUrl}/servicedesk/customer/portals/all/requests/${requestKey}`;
}

/**
 * invariant: updated whenever user info is fetched; an entry expires after
 * 24h.
 */
interface UserMetadata {
  displayName: string;
  expiresAt: number;
}
const userMetadataCache = new Map<string, UserMetadata>();

export function cacheUserDisplayName(accountId: string, displayName: string): void {
  userMetadataCache.set(accountId, {
    displayName,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
  });
}

export function getCachedDisplayName(accountId: string): string | undefined {
  const cached = userMetadataCache.get(accountId);
  if (!cached || cached.expiresAt < Date.now()) {
    userMetadataCache.delete(accountId);
    return undefined;
  }
  return cached.displayName;
}

/**
 * invariant: an MCPToolContext, or any narrower context a vendor client takes
 * (`{ subject }`, a GraphCallContext). When such a context was built from the
 * tool context, `actor` and `agentActor` ride along structurally.
 */
export interface CallerContext {
  subject?: string;
  accountId?: string;
  userEmail?: string;
  actor?: Actor;
  agentActor?: AgentActor;
}

export type CallerFields = ActorFields &
  Partial<AgentFields> & {
    /**
     * invariant: the sentence subject for a message: `agent "{agent}" of
     * {owner}` when an agent is calling (it is the one acting; the owner is
     * whose grants it uses), else the person's `{actor}` label. Never empty.
     */
    caller: string;
    accountId: string | undefined;
  };

/**
 * invariant: the log attributes for a tool call's caller (docs/logging.md):
 * who the person is (`subject`, `user`, `email`, `actor`), the agent when one
 * is calling (`agentId`, `agent`, `owner…`), `caller` for the message, and
 * the provider `accountId` the call rides on.
 *
 * why: synchronous, because a context the transport built already carries its
 * actor; one that does not names the subject with whatever display name the
 * Jira cache holds.
 */
export function callerFields(context: CallerContext): CallerFields {
  const actor =
    context.actor ??
    actorFrom(
      context.subject || context.accountId || '(none)',
      context.accountId ? (getCachedDisplayName(context.accountId) ?? null) : null,
      context.userEmail ?? null
    );
  const agent = context.agentActor ? agentFields(context.agentActor) : undefined;
  return {
    ...actorFields(actor),
    ...(agent ?? {}),
    caller: agent ? `bot "${agent.agent}" of ${agent.owner}` : actor.label,
    accountId: context.accountId,
  };
}

/**
 * invariant: resolves the person from the identity table when the context
 * carries no actor (a vendor client called from a plain web route, a `{
 * subject }` scope). Cached for five minutes; never throws.
 */
export async function callerAttrs(context: CallerContext): Promise<CallerFields> {
  if (context.actor || !context.subject) return callerFields(context);
  return callerFields({ ...context, actor: await describeActor(context.subject) });
}

interface Failure {
  reason: string;
  /**
   * why: Jira's per-field complaints are kept structured, keyed by field id,
   * as well as flattened into `reason`, because a caller that can retry
   * without a refused field needs to know which field that was, and the prose
   * is not parseable.
   */
  fieldErrors: Record<string, string>;
  /**
   * why: the full response body text, for the failure log; `reason` is only a
   * summary.
   */
  raw: string;
}

async function describeFailure(response: Response): Promise<Failure> {
  const body = await response.text().catch(() => '');
  if (!body)
    return { reason: response.statusText || `HTTP ${response.status}`, fieldErrors: {}, raw: '' };

  try {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed)) {
      const fieldErrors: Record<string, string> = {};
      if (isRecord(parsed.errors)) {
        for (const [field, message] of Object.entries(parsed.errors)) {
          fieldErrors[field] = String(message);
        }
      }

      // vendor: errorMessages holds the whole-request complaint, while
      // `errors` details individual fields. Both are reported, errorMessages
      // first.
      const parts: string[] = [];
      if (Array.isArray(parsed.errorMessages) && parsed.errorMessages.length > 0) {
        parts.push(parsed.errorMessages.join('; '));
      }
      if (typeof parsed.errorMessage === 'string' && parsed.errorMessage) {
        parts.push(parsed.errorMessage);
      }
      const fieldPart = Object.entries(fieldErrors)
        .map(([field, message]) => `${field}: ${message}`)
        .join('; ');
      if (fieldPart) parts.push(fieldPart);

      if (parts.length > 0) return { reason: parts.join(' | '), fieldErrors, raw: body };
    }
  } catch {
    // why: not JSON, so fall through to the truncated raw body.
  }

  return { reason: body.slice(0, 300), fieldErrors: {}, raw: body };
}

/**
 * security: read off the fetcher's `grantKey` (`provider:account-or-subject`)
 * for log context. Never a token: these records are persisted by the Postgres
 * log adapter and are readable over HTTP.
 */
function grantScope(auth: AuthedFetch): { accountId?: string } {
  const [, accountId] = auth.grantKey.split(':');
  return { accountId: accountId || undefined };
}

/**
 * invariant: the delegate behind `auth` attaches the credential, refreshes it
 * when due and retries once on a 401. So a 401 that reaches here is
 * Atlassian's final word, and a refusal the delegate issued itself (no grant,
 * revoked, host not allowed) is told apart by `delegateRefusal`.
 *
 * why: throws JiraApiError on any non-2xx. This previously returned the
 * response untouched "so callers can handle non-ok statuses", but no caller
 * ever did, so a 404 or 410 was parsed as JSON, failed an
 * `isArray(data.issues)` check, and surfaced as "no results" or even a false
 * success message. Failing loudly here is what makes a wrong endpoint visible
 * instead of silently empty.
 */
export async function jiraFetch(
  url: string,
  auth: AuthedFetch,
  options?: RequestInit
): Promise<Response> {
  const scope = grantScope(auth);
  const method = options?.method || 'GET';
  // why: the fetcher carries only its grant key, so the account is resolved
  // (cached) to the person who connected it, for every line about this
  // exchange.
  const who = actorFields(await describeAccountActor(scope.accountId));
  logger.debug('{actor} is calling Jira: {method} {url}', {
    component: 'jira/fetch',
    ...who,
    accountId: scope.accountId,
    url,
    method,
  });

  // vendor: a FormData body must carry its own multipart boundary, so no
  // Content-Type may be preset for it; fetch generates the header from the
  // body.
  const contentTypeHeader: Record<string, string> =
    options?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' };
  // why: a stalled upstream must become an error the caller can render, never
  // a tool call that hangs while the MCP stream keepalives forever. Multipart
  // uploads get the long budget: 20MB on a slow link is minutes, not 15s.
  const timeoutMs = options?.body instanceof FormData ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS;

  // why: no Authorization here: the delegate attaches it, and drops one a
  // caller sets.
  const headers = {
    Accept: 'application/json',
    ...contentTypeHeader,
    ...options?.headers,
  };

  let response: Response;
  try {
    response = await auth(url, {
      ...options,
      headers,
      signal: timeoutSignal(options ?? {}, timeoutMs),
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new JiraApiError(
        `Jira API request timed out after ${timeoutMs}ms — the site may be slow or unreachable`,
        504
      );
    }
    throw new JiraApiError('Could not reach the Jira API', 502);
  }
  logger.debug('Jira answered {status} to {actor} for {method} {url}', {
    component: 'jira/fetch',
    ...who,
    accountId: scope.accountId,
    url,
    method,
    status: response.status,
  });

  // why: the delegate's own refusal never reached Atlassian: a missing or
  // revoked grant, a failed refresh, a host outside the provider's own. Said
  // in the words the resolvers used to return, so a handler renders it
  // unchanged.
  const refusal = delegateRefusal(response);
  if (refusal) {
    logger.warn(
      "the delegate refused {actor}'s Jira call ({refusal}) before it reached Atlassian; {method} {url} was not made",
      {
        component: 'jira/fetch',
        ...who,
        accountId: scope.accountId,
        url,
        method,
        refusal,
      }
    );
    throw new JiraApiError(
      refusal === 'GRANT_REVOKED' ? 'GRANT_REVOKED' : grantRefusalText(refusal, 'Jira'),
      response.status,
      refusal === 'GRANT_REVOKED' || refusal === 'NO_GRANT' || refusal === 'REFRESH_FAILED'
    );
  }

  if (!response.ok) {
    const failure = await describeFailure(response);
    // why: every failure (401/403 included) logs the full exchange, request
    // payload and response body, scoped to tenant and OIDC user, because a
    // status plus a one-line reason was repeatedly not enough to diagnose
    // anything.
    //
    // security: the Authorization header never reaches the log, and the
    // bodies are secure()-marked. They can carry user content (comments,
    // descriptions), so the console masks them, and the Postgres adapter
    // encrypts them at rest once encrypt/decrypt keys are configured.
    logger.warn("Jira refused {actor}'s {method} {url} with {status}: {reason}", {
      component: 'jira/fetch',
      ...who,
      accountId: scope.accountId,
      url,
      method,
      status: response.status,
      reason: failure.reason,
      requestBody: secureOrAbsent(describeRequestBody(options?.body)),
      responseBody: secureOrAbsent(truncateForLog(failure.raw) || undefined),
    });
    throw new JiraApiError(
      `Jira API ${response.status}: ${failure.reason}`,
      response.status,
      response.status === 401,
      failure.fieldErrors
    );
  }

  // security: successful exchanges log the shape of the call, never its
  // payloads. They used to carry both bodies (secure()-marked) so a 2xx that
  // did the WRONG thing could be diagnosed from the log, but that persisted a
  // copy of every issue, comment and page a tenant's users touched into the
  // logs table for the retention window, readable over HTTP by tenant users.
  // The failure path keeps its bodies: a 4xx/5xx is rare, is what actually
  // needs diagnosing, and carries the provider's complaint rather than the
  // user's content.
  logger.debug("Jira accepted {actor}'s {method} {url} with {status}", {
    component: 'jira/fetch',
    ...who,
    accountId: scope.accountId,
    url,
    method,
    status: response.status,
  });

  return response;
}

/** why: undefined stays undefined, not '[secure]'. */
function secureOrAbsent(value: string | undefined) {
  return value === undefined ? undefined : secure(value);
}

/** why: enough to diagnose, bounded against megabyte payloads. */
function truncateForLog(text: string): string {
  // why: 1300, not more. secure() bodies encrypt to ~1.4x base64url, and
  // values past ~2KB fall into blob storage where the adapter does not
  // decrypt on read. 1300 keeps the ciphertext inline, so the viewer shows
  // plaintext.
  return text.length > 1300 ? `${text.slice(0, 1300)}… (${text.length} chars total)` : text;
}

/**
 * security: bodies here are JSON strings or multipart uploads. Headers are
 * deliberately NOT represented: the bearer token must never reach the logs
 * table.
 */
function describeRequestBody(body: RequestInit['body'] | undefined): string | undefined {
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'string') return truncateForLog(body);
  if (body instanceof FormData) return '[multipart form data]';
  return '[non-text body]';
}

export class JiraApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public isAuthError: boolean = status === 401,
    /** why: Jira's per-field complaints, so a caller can retry without them. */
    public fieldErrors: Record<string, string> = {}
  ) {
    super(message);
    this.name = 'JiraApiError';
  }
}
