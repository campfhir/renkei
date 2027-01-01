/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Outlook (Microsoft Graph) MCP tools over the caller's own delegated grant
 * ("Renkei reads my mailbox as me"). Every call runs on that user's grant
 * — an AuthedFetch the delegate authenticates — so the tools see exactly
 * what the user can see, nothing more, and no token enters this process.
 *
 * Mostly reads — list/get/search mail, calendar view, To Do tasks, the
 * employee directory — plus three acting tools the user asked Renkei to be
 * able to take: send a mail, create a calendar event (which sends the
 * invites), and respond to an invite (accept / tentative / decline /
 * propose a new time). The acting tools carry readOnlyHint false, so org
 * read-only mode disables them.
 *
 * Auth is injected (see ../graph/graph-auth.ts's GraphAuth) rather than
 * resolved inline — production passes the caller's own Microsoft grant,
 * shared with the SharePoint/OneDrive tools since all three close over the
 * same context (see registry.ts). auth.resolve() is called fresh on every
 * tool invocation rather than once at registration: grants are revoked and
 * reconnected, handlers are cached, and a stale closure was exactly the
 * failure mode the Jira tools solved with a token-cache layer. Tool volume
 * here is low enough to resolve fresh per call.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  CATEGORY_COLORS,
  GRAPH_BASE_URL,
  GateTimeoutError,
  buildMailQueryPath,
  categoryColorName,
  categoryPreset,
  clientSideSelect,
  describeFlag,
  followUpPatch,
  graphBatch,
  graphFetch,
  hasClientSideFilter,
  headersForLog,
  mailSearchFiltersOf,
  matchesClientSide,
  retryAfterSeconds,
  senderDomainOf,
  withCategoryChanges,
} from '@renkei/connector-microsoft';
import { isRecord } from '@renkei/guards';
import { actMeta } from '@renkei/tool-outcomes';
import type { AuthedFetch } from '@renkei/delegate-client';
import { isTimeZone, zonedTime } from '@renkei/settings/zone-time';
import { getPersonTimeZone } from '@renkei/user-prefs';
import { logger, secure } from '@/lib/logger';
import { withScopeGate } from '../capability-gate';
import { callerFields, withPresentationHint, type MCPToolContext } from '../common';
import {
  APP_ONLY_META,
  EMAIL_COMPOSE_URI,
  ISSUE_PREVIEW_URI,
  confirmGuard,
  previewToolMeta,
  newPreviewId,
} from '../widgets';
import { allDaySpan, allDayTimes, daysOfEvent, describeAllDay } from './all-day';
import { prependComment } from './comment-body';
import {
  EVENT_ATTACHMENT_SELECT,
  MAX_ATTACHED_EVENTS,
  eventAttachmentName,
  eventItemAttachment,
} from './event-attachment';
import {
  MESSAGE_ATTACHMENT_INLINE_MAX,
  attachCopyToDraft,
  fileAttachments,
  inlineAttachment,
  type FileAttachments,
  type FileCopy,
} from './file-attachments';
import { MAX_ATTACHED_FILES, withSharedFiles } from './file-refs';
import { markdownToHtml } from './markdown';
import { describeGraphRecurrence, parseRecurrence, recurrenceFieldSchema } from './recurrence';
import type { GraphAuth } from '../graph/graph-auth';
import {
  DIRECTORY_SEARCH_HEADERS,
  DIRECTORY_USER_SELECT,
  searchDirectoryUsers,
} from '../graph/directory';
import { REQUEST_TIMEOUT_MS, isTimeoutError } from '../fetch-guard';
import { registerBulkJobTools } from './bulk-jobs';
import { FOLLOW_UP_DATES_HINT, followUpFields } from './follow-up';
import { registerOutlookPreviewLookups } from './preview-lookups';
import {
  actionsBody,
  describeRule,
  doesSomething,
  mergeRulePart,
  predicatesBody,
  ruleActionsSchema,
  ruleConditionsSchema,
  ruleExceptionsSchema,
} from './rules';
import { createUploadSlot } from '../upload-slots';
import { extractText } from '@renkei/document-text';

export const OUTLOOK_MCP_CONNECTOR = 'microsoft';

function describeStatus(
  status: number,
  responseBody = '',
  retryAfter: number | null = null
): string {
  const detail = graphErrorDetail(responseBody);
  const suffix = detail ? ` — ${detail}` : '';
  // What Microsoft asked for, when it said: the model reads this and the
  // person sees it, and "try again shortly" was a guess where Graph had
  // named the number.
  const wait = retryAfter !== null ? ` Microsoft asks for a ${retryAfter}s pause first.` : '';
  if (status === 403) {
    return (
      'Graph refused (403) — the grant likely lacks the needed scope, or the Entra app is ' +
      'missing the delegated permission. Reconnect Microsoft after the admin fixes the app.' +
      suffix
    );
  }
  if (status === 429) return `Graph is rate limiting (429); try again shortly.${wait}${suffix}`;
  if (status === 503 && detail.includes('CommandConcurrencyLimitReached')) {
    return (
      'The mailbox is busy (503): Exchange runs only a few requests per mailbox at a time and ' +
      `others are in flight — try again shortly.${wait}${suffix}`
    );
  }
  return `Microsoft Graph answered ${status}${suffix}${wait}`;
}

/** The sentence for a request that never got an answer. */
function describeFetchFailure(error: unknown): string {
  if (isTimeoutError(error)) return `graph.microsoft.com timed out after ${REQUEST_TIMEOUT_MS}ms`;
  if (error instanceof GateTimeoutError) {
    return (
      'The mailbox is busy with other Renkei requests (Exchange runs only a few per mailbox at ' +
      'a time); try again in a moment.'
    );
  }
  return 'Could not reach graph.microsoft.com';
}

/**
 * Graph's own account of what was wrong, pulled out of the error body.
 *
 * Without this a rejected query reads only "Microsoft Graph answered 400",
 * which is what a caller sees and what gets reported — the body went to the
 * log, where nobody triaging from the chat side can reach it. Diagnosing the
 * InefficientFilter bug this shipped alongside took a session of bisecting
 * parameters that Graph would have named outright.
 *
 * Only the code and message are taken. `innerError` carries request ids and
 * timestamps that say nothing to the person reading, and the message itself
 * is Microsoft's fixed prose about the QUERY, not mailbox content — nothing
 * from a message body reaches here.
 */
function graphErrorDetail(responseBody: string): string {
  if (!responseBody) return '';
  let parsed: unknown;
  try {
    parsed = JSON.parse(responseBody);
  } catch {
    return '';
  }
  const error = rec(rec(parsed).error);
  const code = str(error.code);
  const message = str(error.message);
  if (!code && !message) return '';
  const detail = code && message ? `${code}: ${message}` : code || message;
  // Bounded: Graph is terse here, but a caller's reply should never be
  // dominated by an error string.
  return detail.length > 400 ? `${detail.slice(0, 400)}…` : detail;
}

/** Cap a logged body: enough to diagnose, bounded against megabyte payloads. */
function truncateForLog(text: string): string {
  return text.length > 1300 ? `${text.slice(0, 1300)}… (${text.length} chars total)` : text;
}

async function graphGet(
  context: MCPToolContext,
  auth: AuthedFetch,
  pathAndQuery: string,
  extraHeaders?: Record<string, string>
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; error: string }> {
  let response: Response;
  try {
    response = await graphFetch(auth, pathAndQuery, {
      headers: {
        Prefer: 'outlook.body-content-type="text"',
        ...extraHeaders,
      },
      lane: 'interactive',
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  } catch (error) {
    logger.warn(
      "{caller}'s {method} {path} did not reach Microsoft Graph ({why}); the tool reported it as unreachable: {error}",
      {
        component: 'outlook/fetch',
        ...callerFields(context),
        method: 'GET',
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
    return { ok: false, error: describeFetchFailure(error) };
  }
  const responseBody = await response.text().catch(() => '');
  if (!response.ok) {
    logger.warn("Microsoft Graph answered {status} to {caller}'s {method} {path}", {
      component: 'outlook/fetch',
      ...callerFields(context),
      method: 'GET',
      path: pathAndQuery,
      status: response.status,
      responseHeaders: headersForLog(response.headers),
      responseBody: responseBody ? secure(truncateForLog(responseBody)) : undefined,
    });
    return {
      ok: false,
      error: describeStatus(response.status, responseBody, retryAfterSeconds(response.headers)),
    };
  }
  let body: unknown = null;
  try {
    body = JSON.parse(responseBody);
  } catch {
    // fall through to the malformed check
  }
  if (typeof body !== 'object' || body === null) {
    return { ok: false, error: 'Malformed Graph API response' };
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return { ok: true, body: body as Record<string, unknown> };
}

/** POST to Graph; 202/204 answers have no body, JSON answers are parsed. */
async function graphPost(
  context: MCPToolContext,
  auth: AuthedFetch,
  pathAndQuery: string,
  json: unknown
): Promise<{ ok: true; body: Record<string, unknown> | null } | { ok: false; error: string }> {
  let response: Response;
  const requestBody = JSON.stringify(json);
  try {
    response = await graphFetch(auth, pathAndQuery, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: requestBody,
      lane: 'interactive',
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  } catch (error) {
    logger.warn(
      "{caller}'s {method} {path} did not reach Microsoft Graph ({why}); the tool reported it as unreachable: {error}",
      {
        component: 'outlook/fetch',
        ...callerFields(context),
        method: 'POST',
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
    return { ok: false, error: describeFetchFailure(error) };
  }
  const responseBody = await response.text().catch(() => '');
  if (!response.ok) {
    logger.warn("Microsoft Graph answered {status} to {caller}'s {method} {path}", {
      component: 'outlook/fetch',
      ...callerFields(context),
      path: pathAndQuery,
      method: 'POST',
      status: response.status,
      responseHeaders: headersForLog(response.headers),
      requestBody: secure(truncateForLog(requestBody)),
      responseBody: responseBody ? secure(truncateForLog(responseBody)) : undefined,
    });
    return {
      ok: false,
      error: describeStatus(response.status, responseBody, retryAfterSeconds(response.headers)),
    };
  }
  let body: unknown = null;
  try {
    body = JSON.parse(responseBody);
  } catch {
    // 202 Accepted / 204 No Content — success with nothing to parse.
  }
  return {
    ok: true,
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    body: typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : null,
  };
}

/** PATCH to Graph; puts the comment and any added recipients on a reply/forward draft before it is sent. */
async function graphPatch(
  context: MCPToolContext,
  auth: AuthedFetch,
  pathAndQuery: string,
  json: unknown
): Promise<{ ok: true } | { ok: false; error: string }> {
  const requestBody = JSON.stringify(json);
  let response: Response;
  try {
    response = await graphFetch(auth, pathAndQuery, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: requestBody,
      lane: 'interactive',
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  } catch (error) {
    logger.warn(
      "{caller}'s {method} {path} did not reach Microsoft Graph ({why}); the tool reported it as unreachable: {error}",
      {
        component: 'outlook/fetch',
        ...callerFields(context),
        method: 'PATCH',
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
    return { ok: false, error: describeFetchFailure(error) };
  }
  if (!response.ok) {
    const responseBody = await response.text().catch(() => '');
    logger.warn("Microsoft Graph answered {status} to {caller}'s {method} {path}", {
      component: 'outlook/fetch',
      ...callerFields(context),
      path: pathAndQuery,
      method: 'PATCH',
      status: response.status,
      responseHeaders: headersForLog(response.headers),
      requestBody: secure(truncateForLog(requestBody)),
      responseBody: responseBody ? secure(truncateForLog(responseBody)) : undefined,
    });
    return {
      ok: false,
      error: describeStatus(response.status, responseBody, retryAfterSeconds(response.headers)),
    };
  }
  return { ok: true };
}

/** DELETE a Graph resource — used only as best-effort cleanup of an orphaned draft. */
async function graphDelete(
  context: MCPToolContext,
  auth: AuthedFetch,
  pathAndQuery: string
): Promise<void> {
  try {
    const response = await graphFetch(auth, pathAndQuery, {
      method: 'DELETE',
      lane: 'interactive',
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    if (!response.ok) {
      logger.warn(
        "Microsoft Graph answered {status} when {caller}'s orphaned draft was deleted; it stays in the mailbox's Drafts folder",
        {
          component: 'outlook/fetch',
          ...callerFields(context),
          path: pathAndQuery,
          status: response.status,
          responseHeaders: headersForLog(response.headers),
        }
      );
    }
  } catch (error) {
    // Best-effort only — the draft is left in the mailbox's Drafts folder.
    logger.warn(
      "{caller}'s orphaned draft could not be deleted; it stays in the mailbox's Drafts folder: {error}",
      {
        component: 'outlook/fetch',
        ...callerFields(context),
        path: pathAndQuery,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
}

/**
 * DELETE a Graph resource and report success/failure — unlike `graphDelete`
 * above (best-effort orphaned-draft cleanup, failures only logged), an
 * intentional delete like removing a mail folder must surface a failure to
 * the caller rather than swallow it.
 */
async function graphDeleteChecked(
  context: MCPToolContext,
  auth: AuthedFetch,
  pathAndQuery: string
): Promise<{ ok: true } | { ok: false; error: string; notFound?: true }> {
  let response: Response;
  try {
    response = await graphFetch(auth, pathAndQuery, {
      method: 'DELETE',
      lane: 'interactive',
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  } catch (error) {
    logger.warn(
      "{caller}'s {method} {path} did not reach Microsoft Graph ({why}); the tool reported it as unreachable: {error}",
      {
        component: 'outlook/fetch',
        ...callerFields(context),
        method: 'DELETE',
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
    return { ok: false, error: describeFetchFailure(error) };
  }
  if (!response.ok) {
    const responseBody = await response.text().catch(() => '');
    logger.warn("Microsoft Graph answered {status} to {caller}'s {method} {path}", {
      component: 'outlook/fetch',
      ...callerFields(context),
      path: pathAndQuery,
      method: 'DELETE',
      status: response.status,
      responseHeaders: headersForLog(response.headers),
      responseBody: responseBody ? secure(truncateForLog(responseBody)) : undefined,
    });
    return {
      ok: false,
      error: describeStatus(response.status, responseBody, retryAfterSeconds(response.headers)),
      ...(response.status === 404 ? { notFound: true as const } : {}),
    };
  }
  return { ok: true };
}

function values(body: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(body.value)
    ? body.value.filter(
        (item): item is Record<string, unknown> => typeof item === 'object' && item !== null
      )
    : [];
}

function textResult(value: string) {
  return { content: [{ type: 'text' as const, text: value }] };
}

function errText(value: string) {
  return { content: [{ type: 'text' as const, text: value }], isError: true };
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function rec(value: unknown): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function senderOf(message: Record<string, unknown>): string {
  const address = rec(rec(message.from).emailAddress);
  return str(address.name) || str(address.address) || '(unknown sender)';
}

/**
 * The GROUPING key: address only, lowercased. Anything involving the
 * display name is a bad key — automated senders routinely vary it per
 * message ("Jira (PROJ-1)", "Jira (PROJ-2)") while the address stays
 * constant, and collapsing exactly that is the point of sender grouping.
 */
function senderKeyOf(message: Record<string, unknown>): string {
  const address = rec(rec(message.from).emailAddress);
  return (str(address.address) || str(address.name) || '(unknown sender)').toLowerCase();
}

/** The human-readable label for a group — name plus address when both exist. */
function senderLabelOf(message: Record<string, unknown>): string {
  const address = rec(rec(message.from).emailAddress);
  const email = str(address.address);
  const name = str(address.name);
  if (!email) return name || '(unknown sender)';
  return name ? `${name} <${email}>` : email;
}

/**
 * Content types whose bytes are worth decoding straight to text for the
 * model, rather than handing back base64 it can do nothing with.
 * Deliberately a allow-list of formats that are genuinely plain text —
 * PDF/DOCX/XLSX are binary container formats that would decode to noise,
 * so they're reported as binary instead of pretending to extract them.
 */
function isTextualContentType(contentType: string): boolean {
  const type = contentType.toLowerCase().split(';')[0]?.trim() ?? '';
  if (type.startsWith('text/')) return true;
  if (type.endsWith('+json') || type.endsWith('+xml')) return true;
  return [
    'application/json',
    'application/xml',
    'application/csv',
    'application/javascript',
    'application/x-yaml',
    'application/yaml',
    'application/sql',
    'application/x-sh',
  ].includes(type);
}

/** Decoded-text ceiling per attachment — matches outlook_get_message's body cap. */
const ATTACHMENT_TEXT_MAX_CHARS = 60_000;
/**
 * Formats the model can be shown as-is: PDFs (page-rendered by the
 * provider from a document block) and the raster images vision models
 * accept. Everything else binary goes through text extraction only.
 */
const RENDERABLE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
/**
 * Ceiling on bytes attached as a viewable document/image. These bytes ride
 * the MCP transport once and become typed content the provider decodes —
 * never text tokens — but page-rendering is priced per page, so huge files
 * still fall back to extracted text alone.
 */
const ATTACHMENT_DOCUMENT_MAX_BYTES = 10_000_000;

/** Human byte size, mirroring graph/client's — this module predates it. */
function byteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function attachmentKindOf(attachment: Record<string, unknown>): string {
  const odataType = str(attachment['@odata.type']);
  if (odataType.includes('itemAttachment')) return 'item';
  if (odataType.includes('referenceAttachment')) return 'reference';
  return 'file';
}

function attachmentLine(attachment: Record<string, unknown>): string {
  const size = typeof attachment.size === 'number' ? attachment.size : 0;
  const kind = attachmentKindOf(attachment);
  return (
    `${str(attachment.name) || '(unnamed)'} — ${str(attachment.contentType) || 'unknown type'}` +
    ` — ${size} bytes` +
    (kind !== 'file' ? ` — ${kind} attachment` : '') +
    (attachment.isInline === true ? ' — inline' : '') +
    ` — id: ${str(attachment.id)}`
  );
}

/**
 * How many 100-message pages a client-side subject scan may pull before
 * giving up and handing the caller a pageToken to continue from. Bounded
 * because a rare substring against a 24k-message mailbox would otherwise
 * walk the entire thing in one tool call.
 */
const SUBJECT_SCAN_PAGE_BUDGET = 10;
/** Same idea for countOnly, which has to walk rows to build a sender breakdown. */
const COUNT_SCAN_PAGE_BUDGET = 10;

function messageLine(message: Record<string, unknown>): string {
  const unread = message.isRead === false;
  return (
    `[${str(message.receivedDateTime)}]${unread ? ' (unread)' : ''} ${senderOf(message)} — ` +
    `${str(message.subject) || '(no subject)'} — id: ${str(message.id)}\n  ` +
    `${str(message.bodyPreview).replace(/\n/g, '\n  ')}`
  );
}

/**
 * outlook_bulk_search_messages's line: no body preview (these results feed
 * bulk actions, not reading), but shows read/flag/category state since
 * that's usually exactly what the caller filtered on.
 */
function bulkSearchLine(message: Record<string, unknown>): string {
  const flag = describeFlag(message.flag);
  const categories = Array.isArray(message.categories)
    ? message.categories.filter((category): category is string => typeof category === 'string')
    : [];
  return (
    `${message.isRead === false ? '(unread) ' : ''}${str(message.subject) || '(no subject)'} — ` +
    `${senderOf(message)} — ${str(message.receivedDateTime)}` +
    (flag ? ` — flag: ${flag}` : '') +
    (categories.length > 0 ? ` — categories: ${categories.join(', ')}` : '') +
    ` — id: ${str(message.id)}`
  );
}

function recipientOf(address: string): { emailAddress: { address: string } } {
  return { emailAddress: { address } };
}

function addressesOf(entries: unknown): string[] {
  return Array.isArray(entries)
    ? entries.map((entry) => str(rec(rec(entry).emailAddress).address)).filter(Boolean)
    : [];
}

/** `base` (Graph's auto-populated recipients, if any) plus `extra`, address de-duplicated. */
function unionAddresses(base: readonly string[], extra: readonly string[]): string[] {
  const seen = new Set(base.map((address) => address.toLowerCase()));
  const merged = [...base];
  for (const address of extra) {
    const key = address.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(address);
    }
  }
  return merged;
}

/**
 * Reply / reply-all / forward all follow the same shape once recipients can
 * be edited: Graph's one-shot `/reply`, `/replyAll`, `/forward` actions only
 * take a comment (and, for forward, a fixed `toRecipients`) — there is no
 * way to also add a cc/bcc or extra "to" in that single call. The
 * `createX` + PATCH + `send` sequence creates a real draft first, so
 * recipients can be edited before it goes out. `additionalTo`/`cc`/`bcc`
 * are unioned onto whatever Graph auto-populated (the original sender for
 * reply, sender + all recipients for reply-all, nothing for forward — so
 * "union with nothing" is exactly "use what was given").
 *
 * The comment rides on that same PATCH rather than on the create call.
 * Graph drops a `comment` into the draft's body verbatim, and that body is
 * HTML whenever the original was — so every newline in the caller's text
 * collapsed into a run-on paragraph, and no formatting was possible at
 * all. `prependComment` renders the caller's Markdown and puts it atop the
 * quoted thread in the draft's own content type instead.
 */
/**
 * How every composed body explains itself. Markdown in, HTML out — the
 * model writes Markdown reliably and Outlook renders HTML reliably, and
 * `markdownToHtml` is the bridge. Spelled out because a model told merely
 * "Markdown" tends to reach for headings and tables; an email wants
 * paragraphs, emphasis and lists.
 */
const MARKDOWN_CONVENTIONS =
  'Markdown: blank lines between paragraphs, **bold**, *italic*, "- " bullets, ' +
  '"1. " numbered lists, [links](https://…). Rendered to HTML';
const BODY_MARKDOWN_HINT = `Body, ${MARKDOWN_CONVENTIONS}`;
const REPLY_MARKDOWN_HINT = `Reply body, ${MARKDOWN_CONVENTIONS} atop the quoted thread`;
const FORWARD_NOTE_HINT = `Note prepended above the forwarded message, ${MARKDOWN_CONVENTIONS}`;

/** What a created (not yet sent) draft looks like to a caller or a preview card. */
interface DraftInfo {
  ok: true;
  draftId: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  /**
   * The caller's own Markdown, as given: the whole body for a compose, the
   * comment atop the quoted thread for a reply/forward. NOT Graph's
   * bodyPreview — that is capped at 255 characters and flattened to one
   * line, which is no way to review an email before sending it.
   */
  body: string;
  /**
   * Outlook-on-the-web link to the message, taken straight from Graph.
   *
   * A draft KEEPS its id when it is sent — the message moves to Sent Items
   * rather than being recreated — so the link captured here still resolves
   * afterwards, and it is the only moment a link is available at all:
   * `/send` answers 202 with an empty body. This is what puts an "open it"
   * on the notification for a reply.
   */
  webLink: string;
}

/** A reply-family card's kind, as the Graph action that drafts it. */
const REPLY_ACTIONS = new Map<string, 'createReply' | 'createReplyAll' | 'createForward'>([
  ['reply', 'createReply'],
  ['replyAll', 'createReplyAll'],
  ['forward', 'createForward'],
]);

async function createDraftAction(
  context: MCPToolContext,
  auth: AuthedFetch,
  messageId: string,
  action: 'createReply' | 'createReplyAll' | 'createForward',
  options: {
    comment?: string;
    additionalTo: readonly string[];
    cc: readonly string[];
    bcc: readonly string[];
    attachments?: readonly Record<string, unknown>[];
    files?: readonly FileCopy[];
  }
): Promise<DraftInfo | { ok: false; error: string }> {
  const created = await graphPost(
    context,
    auth,
    `/me/messages/${encodeURIComponent(messageId)}/${action}`,
    {}
  );
  if (!created.ok) return created;
  const draft = created.body ?? {};
  const draftId = str(draft.id);
  if (!draftId) return { ok: false, error: 'Graph did not return a draft id' };

  const toRecipients = unionAddresses(addressesOf(draft.toRecipients), options.additionalTo);
  const ccRecipients = unionAddresses(addressesOf(draft.ccRecipients), options.cc);
  const bccRecipients = unionAddresses(addressesOf(draft.bccRecipients), options.bcc);
  const needsRecipientPatch =
    options.additionalTo.length > 0 || options.cc.length > 0 || options.bcc.length > 0;
  if (needsRecipientPatch || options.comment) {
    if (toRecipients.length === 0) {
      // Forward auto-populates nothing, so this only fires for a forward
      // whose caller-supplied "to" turned out empty — reply/reply-all always
      // have Graph's own auto-populated sender/all to fall back to.
      await graphDelete(context, auth, `/me/messages/${encodeURIComponent(draftId)}`);
      return { ok: false, error: 'No recipient to send to' };
    }
    const patched = await graphPatch(context, auth, `/me/messages/${encodeURIComponent(draftId)}`, {
      ...(options.comment ? { body: prependComment(rec(draft.body), options.comment) } : {}),
      ...(needsRecipientPatch
        ? {
            toRecipients: toRecipients.map(recipientOf),
            ...(ccRecipients.length > 0 ? { ccRecipients: ccRecipients.map(recipientOf) } : {}),
            ...(bccRecipients.length > 0 ? { bccRecipients: bccRecipients.map(recipientOf) } : {}),
          }
        : {}),
    });
    if (!patched.ok) {
      await graphDelete(context, auth, `/me/messages/${encodeURIComponent(draftId)}`);
      return patched;
    }
  }
  for (const attachment of options.attachments ?? []) {
    const attached = await graphPost(
      context,
      auth,
      `/me/messages/${encodeURIComponent(draftId)}/attachments`,
      attachment
    );
    if (!attached.ok) {
      await graphDelete(context, auth, `/me/messages/${encodeURIComponent(draftId)}`);
      return attached;
    }
  }
  for (const file of options.files ?? []) {
    const attached = await attachCopyToDraft(context, auth, draftId, file);
    if (!attached.ok) {
      await graphDelete(context, auth, `/me/messages/${encodeURIComponent(draftId)}`);
      return attached;
    }
  }

  return {
    ok: true,
    draftId,
    to: toRecipients,
    cc: ccRecipients,
    bcc: bccRecipients,
    subject: str(draft.subject),
    body: options.comment ?? '',
    webLink: str(draft.webLink),
  };
}

/**
 * Graph's PidTagDeferredSendTime: a message carrying it sits in the Outbox
 * and Exchange delivers it at that instant. It is the only scheduled send
 * the API offers, set as an extended property on the message itself.
 */
const DEFERRED_SEND_PROPERTY_ID = 'SystemTime 0x3FEF';
const MIN_SCHEDULE_LEAD_MS = 60_000;
const SEND_AT_HINT =
  'Schedule delivery for a later moment: an ISO 8601 timestamp WITH a UTC offset or "Z", ' +
  'e.g. 2026-11-02T14:00:00-05:00 — resolve "9am Monday" with resolve_date first. Omit to ' +
  "send now. It must be at least a minute ahead. The message waits in Outlook's Outbox " +
  'and Exchange sends it then; deleting it from the Outbox cancels it.';
/** Preview tools only pre-set the card's "Send later" time; the user confirms it on the card. */
const PREVIEW_SEND_AT_HINT =
  'Pre-set the preview card\'s "Send later" time to this moment (same format as sendAt on ' +
  'outlook_send_mail: ISO 8601 with a UTC offset or "Z", resolved with resolve_date first). ' +
  'The user sees it filled in and can change or clear it before confirming. Omit to leave ' +
  'the card on Send.';

/** `sendAt` as the UTC instant Graph wants, or null when none was given. */
function parseSendAt(
  value: unknown
): { ok: true; at: string | null } | { ok: false; error: string } {
  const raw = str(value).trim();
  if (!raw) return { ok: true, at: null };
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    return {
      ok: false,
      error: 'sendAt needs a UTC offset or "Z" (e.g. 2026-11-02T14:00:00-05:00).',
    };
  }
  const time = Date.parse(raw);
  if (Number.isNaN(time)) return { ok: false, error: `sendAt "${raw}" is not a valid timestamp.` };
  if (time < Date.now() + MIN_SCHEDULE_LEAD_MS) {
    return { ok: false, error: 'sendAt must be at least a minute in the future.' };
  }
  return { ok: true, at: new Date(time).toISOString() };
}

const scheduledText = (at: string) =>
  `Scheduled for ${at} (UTC). It waits in Outlook's Outbox until then.`;

const deferredSendProperties = (at: string) => ({
  singleValueExtendedProperties: [{ id: DEFERRED_SEND_PROPERTY_ID, value: at }],
});

/** What the discard tool answers for a draft Outlook no longer holds. */
const DRAFT_GONE_TEXT =
  'The draft is no longer in Outlook: it was already sent or deleted there. Nothing was ' +
  'deleted by this card.';

/** Send an existing draft. `keepOnFailure` leaves it in Drafts for a retry. */
async function sendDraft(
  context: MCPToolContext,
  auth: AuthedFetch,
  draftId: string,
  keepOnFailure = false,
  sendAt: string | null = null
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (sendAt) {
    const deferred = await graphPatch(
      context,
      auth,
      `/me/messages/${encodeURIComponent(draftId)}`,
      deferredSendProperties(sendAt)
    );
    if (!deferred.ok) {
      if (!keepOnFailure) {
        await graphDelete(context, auth, `/me/messages/${encodeURIComponent(draftId)}`);
      }
      return deferred;
    }
  }
  const sent = await graphPost(
    context,
    auth,
    `/me/messages/${encodeURIComponent(draftId)}/send`,
    {}
  );
  if (!sent.ok && !keepOnFailure) {
    await graphDelete(context, auth, `/me/messages/${encodeURIComponent(draftId)}`);
  }
  return sent.ok ? { ok: true } : sent;
}

async function sendDraftAction(
  context: MCPToolContext,
  auth: AuthedFetch,
  messageId: string,
  action: 'createReply' | 'createReplyAll' | 'createForward',
  options: {
    comment?: string;
    additionalTo: readonly string[];
    cc: readonly string[];
    bcc: readonly string[];
    attachments?: readonly Record<string, unknown>[];
    files?: readonly FileCopy[];
  },
  sendAt: string | null = null
): Promise<{ ok: true; webLink: string; subject: string } | { ok: false; error: string }> {
  const created = await createDraftAction(context, auth, messageId, action, options);
  if (!created.ok) return created;
  const sent = await sendDraft(context, auth, created.draftId, false, sendAt);
  if (!sent.ok) return sent;
  return { ok: true, webLink: created.webLink, subject: created.subject };
}

/**
 * The receipt for a message that has just gone out, so its notification can
 * name it and link to it.
 *
 * The SUBJECT is the identifier, not the message id. A person says "the one
 * about the invoice"; nobody has ever read a Graph message id aloud, and a
 * notification reading "Sent an email AAMkAGI2…" is worse than one that
 * just says "Sent an email". Quoted so it reads as a title rather than as
 * the rest of the sentence.
 */
function sentMailMeta(sent: { webLink: string; subject: string }): Record<string, unknown> {
  return actMeta({
    ...(sent.subject ? { id: `“${sent.subject}”` } : {}),
    ...(sent.webLink ? { url: sent.webLink } : {}),
  });
}

const CALENDAR_ZONE_HINT =
  'IANA time zone the times are given in, e.g. America/Chicago (default: the person\u2019s own when known, else UTC)';

/** Graph answers with the event's times in `timezone`, beside the text bodies graphGet asks for. */
const timesIn = (timezone: string): Record<string, string> => ({
  Prefer: `outlook.body-content-type="text", outlook.timezone="${timezone}"`,
});

/**
 * The zone a calendar read answers in: the one asked for, else the
 * person's own, else UTC. Null for a name that is no zone.
 */
async function calendarZone(context: MCPToolContext, asked: string): Promise<string | null> {
  if (asked) return isTimeZone(asked) ? asked : null;
  return (context.subject ? await getPersonTimeZone(context.subject) : null) ?? 'UTC';
}

const ATTACH_EVENTS_HINT =
  `Calendar events to attach, by id from outlook_list_events/outlook_get_event (at most ` +
  `${MAX_ATTACHED_EVENTS}). Each arrives as a calendar item the recipient can open and add ` +
  `to their own calendar; for a repeating event, the series id attaches the whole series. ` +
  `Attach only the events the user asked to send.`;

/** The events an email carries: what Graph is sent for each, and what the person calls them. */
interface EventAttachments {
  ok: true;
  attachments: Record<string, unknown>[];
  events: { id: string; name: string }[];
}

function eventIdsOf(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.map(String).filter(Boolean))] : [];
}

const ATTACH_FILES_HINT =
  `Files to send with the email (at most ${MAX_ATTACHED_FILES}), each by where it lives: ` +
  `"chat:<file id>" for a file of this chat, "onedrive:<path or link>" for one in the ` +
  `person's OneDrive, "sharepoint:<link>" for one in SharePoint. Never pass file content. ` +
  `Each goes as a sharing link under the text (a chat's file is put in their OneDrive first), ` +
  `so the recipient opens the one file rather than a copy.`;
const ATTACH_AS_HINT =
  'How attachFiles go. Leave it out: they are shared as links, or attached as copies when ' +
  'the person has no OneDrive. "copy" attaches the files themselves: only when the person ' +
  'said to attach directly. "link" insists on links.';
const UPLOAD_TO_HINT =
  'Where a chat\u2019s file is put before it is shared. Leave it out for the person\u2019s ' +
  'OneDrive (an "Email attachments" folder). "onedrive:<folder path>" names another folder ' +
  'there; "sharepoint:<link to a folder>" only when the person asked for SharePoint.';

const SHARE_ACCESS_HINT =
  'Who can open the shared links and what they may do. Leave it out: everyone in the ' +
  'organization can view, and sharing can be changed after the email has gone. Set it only ' +
  'when the person said who should have access: `with` "people" gives access to the ' +
  'addresses in `people` (the email\u2019s recipients when none are named), "anyone" makes a ' +
  'link that needs no sign-in (an organization may refuse it); `can` "edit" lets them change ' +
  'the file.';

/** What went with the email, for the tool's answer: the copies and events, the links, and any note. */
function attachedText(events: EventAttachments['events'], files?: FileAttachments): string {
  const attached = [...events, ...(files?.copies ?? [])].map((each) => each.name);
  const shared = (files?.links ?? []).map((link) => link.name);
  return (
    (attached.length > 0 ? ` Attached: ${attached.join(', ')}.` : '') +
    (shared.length > 0 ? ` Shared as links (${files?.shared}): ${shared.join(', ')}.` : '') +
    (files?.note ? ` ${files.note}` : '')
  );
}

/** The files a call names, fetched (file-attachments.ts). */
const filesOf = (context: MCPToolContext, auth: AuthedFetch, args: Record<string, unknown>) =>
  fileAttachments(context, auth, {
    refs: args.attachFiles,
    attachAs: args.attachAs,
    uploadTo: args.uploadTo,
    shareAccess: args.shareAccess,
    recipients: [args.to, args.additionalTo, args.cc, args.bcc].flatMap((list) =>
      Array.isArray(list) ? list.map(String).filter(Boolean) : []
    ),
  });

/** The copies as a preview card lists them, and names them again for a rebuilt draft. */
const attachedFilesOf = (files: FileAttachments) =>
  files.copies.map((file) => ({ ref: file.ref, name: file.name }));

/**
 * Read the events named and write each out as an attachment
 * (event-attachment.ts). One that cannot be read fails the whole call
 * before anything is drafted or sent: an email that says "invite attached"
 * does not go out without it.
 */
async function eventAttachments(
  context: MCPToolContext,
  auth: AuthedFetch,
  eventIds: readonly string[]
): Promise<EventAttachments | { ok: false; error: string }> {
  if (eventIds.length > MAX_ATTACHED_EVENTS) {
    return { ok: false, error: `At most ${MAX_ATTACHED_EVENTS} events can be attached.` };
  }
  const found: EventAttachments = { ok: true, attachments: [], events: [] };
  if (eventIds.length === 0) return found;
  // The body as Outlook holds it, and the times in the person's own zone
  // so a repeating event keeps its wall-clock time across a clock change.
  const timezone = (await calendarZone(context, '')) ?? 'UTC';
  for (const id of eventIds) {
    const read = await graphGet(
      context,
      auth,
      `/me/events/${encodeURIComponent(id)}?$select=${EVENT_ATTACHMENT_SELECT}`,
      { Prefer: `outlook.body-content-type="html", outlook.timezone="${timezone}"` }
    );
    if (!read.ok) {
      return { ok: false, error: `Event ${id} could not be attached: ${read.error}` };
    }
    const attachment = eventItemAttachment(read.body);
    if (!attachment) {
      return { ok: false, error: `Event ${id} could not be attached: it has no start or end.` };
    }
    found.attachments.push(attachment);
    found.events.push({ id, name: eventAttachmentName(read.body) });
  }
  return found;
}

/**
 * A window's end as an instant. Graph reads a time with no offset as UTC;
 * here it is a wall clock in `timezone`, as the answer's times are.
 */
function windowInstant(value: string, timezone: string): string {
  const wall = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(value);
  if (!wall) return value;
  const [year, month, day, hour, minute] = wall.slice(1).map((part) => Number(part ?? 0));
  return zonedTime(timezone, year, month, day, hour, minute).toISOString();
}

/** When an event is, with the zone said: a bare time reads as whatever zone the reader assumes. */
function eventWhen(event: Record<string, unknown>): string {
  const start = rec(event.start);
  const end = rec(event.end);
  if (event.isAllDay === true) {
    // Whole days have no clock to convert, and end at the midnight after the last.
    const days = daysOfEvent(str(start.dateTime), str(end.dateTime));
    if (days) return describeAllDay(days);
  }
  const zone = str(start.timeZone);
  return `${str(start.dateTime)} → ${str(end.dateTime)}${zone ? ` (${zone})` : ''}`;
}

function eventLine(event: Record<string, unknown>): string {
  const organizer = rec(rec(event.organizer).emailAddress);
  return (
    `${str(event.subject) || '(no subject)'} — ${eventWhen(event)}` +
    ` — organizer: ${str(organizer.name) || str(organizer.address) || '(unknown)'}` +
    (str(rec(event.location).displayName) ? ` — ${str(rec(event.location).displayName)}` : '') +
    ` — id: ${str(event.id)}` +
    (event.type === 'seriesMaster'
      ? ' — a recurring series'
      : str(event.seriesMasterId)
        ? ` — one occurrence of a series (series id: ${str(event.seriesMasterId)})`
        : '')
  );
}

/**
 * The event a change or cancellation lands on. An occurrence of a
 * recurring event has its own id and its own start; the series it belongs
 * to is another event (the series master, `seriesMasterId`). Meant for the
 * whole series, the change goes to the master; otherwise to the event
 * given, which for an occurrence leaves the rest of the series alone.
 */
function seriesTargetOf(
  event: Record<string, unknown>,
  wholeSeries: boolean
): { id: string; series: boolean; occurrence: boolean } {
  const seriesMasterId = str(event.seriesMasterId);
  if (event.type === 'seriesMaster') return { id: str(event.id), series: true, occurrence: false };
  if (seriesMasterId && wholeSeries) return { id: seriesMasterId, series: true, occurrence: true };
  return { id: str(event.id), series: false, occurrence: Boolean(seriesMasterId) };
}

const CATEGORY_COLOR_HINT = `Colour: one of ${CATEGORY_COLORS.join(', ')}`;

const unknownColor = (color: string): string =>
  `"${color}" is not a category colour. Use one of: ${CATEGORY_COLORS.join(', ')}.`;

/** Which Graph scope each tool stands on; registration filters against the grant. */
export function outlookScopeFor(toolName: string): string[] {
  switch (toolName) {
    case 'outlook_list_events':
    case 'outlook_get_event':
    case 'outlook_find_meeting_times':
      return ['Calendars.Read'];
    case 'outlook_list_task_lists':
    case 'outlook_list_tasks':
      return ['Tasks.Read'];
    // The preview/confirm pairs stand on the same scope as the sends they
    // gate: a grant that may send may also preview, and vice versa.
    case 'outlook_send_mail':
    case 'outlook_reply_message':
    case 'outlook_reply_all_message':
    case 'outlook_forward_message':
    case 'outlook_send_mail_preview':
    case 'outlook_reply_preview':
    case 'outlook_reply_all_preview':
    case 'outlook_forward_preview':
    case 'outlook_send_draft_confirm':
    case 'outlook_discard_draft_confirm':
    case 'outlook_request_draft_attachment_upload':
      return ['Mail.Send'];
    // The bulk-job pair shares one scope so it appears and disappears
    // together — a status tool without its submit tool (or vice versa) is
    // just noise, the same reasoning as the preview/confirm pairs above.
    case 'outlook_mark_message':
    case 'outlook_flag_message':
    case 'outlook_categorize_message':
    case 'outlook_move_message':
    case 'outlook_start_bulk_mail_job':
    case 'outlook_get_bulk_mail_job':
      return ['Mail.ReadWrite'];
    case 'outlook_create_mail_folder':
    case 'outlook_rename_mail_folder':
    case 'outlook_delete_mail_folder':
      return ['MailboxFolder.ReadWrite'];
    // The category list and the inbox rules live in the mailbox's settings,
    // not in mail. Each read stands on the same scope as its writes so the
    // tools come and go together, like the bulk-job pair above.
    case 'outlook_list_categories':
    case 'outlook_create_category':
    case 'outlook_update_category':
    case 'outlook_delete_category':
    case 'outlook_list_rules':
    case 'outlook_create_rule':
    case 'outlook_update_rule':
    case 'outlook_delete_rule':
      return ['MailboxSettings.ReadWrite'];
    case 'outlook_create_event':
    case 'outlook_update_event':
    case 'outlook_respond_event':
    case 'outlook_cancel_event_preview':
    case 'outlook_cancel_event_confirm':
      return ['Calendars.ReadWrite'];
    case 'outlook_search_users':
    case 'outlook_get_user':
      return ['User.Read.All'];
    case 'outlook_list_groups':
    case 'outlook_list_group_members':
      return ['Group.Read.All'];
    default:
      // list/get/search message tools
      return ['Mail.Read'];
  }
}

// The directory query, its required header and its $select live in
// ../graph/directory.ts — the people picker in the builder needs the same
// three and they are each a silent-failure waiting to drift.
const USER_SELECT = DIRECTORY_USER_SELECT;

function userLine(user: Record<string, unknown>): string {
  const phones = [
    ...(Array.isArray(user.businessPhones)
      ? user.businessPhones.filter((phone): phone is string => typeof phone === 'string')
      : []),
    ...(str(user.mobilePhone) ? [str(user.mobilePhone)] : []),
  ].join(', ');
  return [
    str(user.displayName) || '(no name)',
    str(user.jobTitle),
    str(user.department),
    str(user.officeLocation),
    str(user.mail) || str(user.userPrincipalName),
    phones,
  ]
    .filter(Boolean)
    .join(' — ');
}

function groupKind(group: Record<string, unknown>): string {
  const groupTypes = Array.isArray(group.groupTypes) ? group.groupTypes : [];
  if (groupTypes.includes('Unified')) return 'Microsoft 365 group';
  if (group.mailEnabled === true && group.securityEnabled === true) {
    return 'mail-enabled security group';
  }
  if (group.mailEnabled === true) return 'distribution list';
  return 'security group';
}

export async function registerOutlookTools(
  rawServer: McpServer,
  context: MCPToolContext,
  auth: GraphAuth
): Promise<void> {
  // A tool whose scope this user's grant does not carry is not registered at
  // all — the org may have narrowed the checkboxes, or the user narrowed
  // their own connect.
  const server = withScopeGate(rawServer, context.graphScopes, (name) => outlookScopeFor(name));
  registerOutlookPreviewLookups(context, auth);

  // Attaching an event reads it from the calendar, so the send tools offer
  // it only on a grant that may.
  const attachEventsInput =
    context.graphScopes === undefined || context.graphScopes.includes('Calendars.Read')
      ? {
          attachEventIds: z
            .array(z.string().min(1))
            .max(MAX_ATTACHED_EVENTS)
            .describe(ATTACH_EVENTS_HINT)
            .optional(),
        }
      : {};
  // A file is named by where it lives; nothing about it is gated here,
  // since a chat's file needs no scope and Graph answers for the rest.
  const attachFilesInput = {
    attachFiles: z
      .array(z.string().min(1))
      .max(MAX_ATTACHED_FILES)
      .describe(ATTACH_FILES_HINT)
      .optional(),
    attachAs: z.enum(['link', 'copy']).describe(ATTACH_AS_HINT).optional(),
    uploadTo: z.string().describe(UPLOAD_TO_HINT).optional(),
    shareAccess: z
      .object({
        with: z.enum(['organization', 'people', 'anyone']).optional(),
        people: z.array(z.string().min(1)).optional(),
        can: z.enum(['view', 'edit']).optional(),
      })
      .describe(SHARE_ACCESS_HINT)
      .optional(),
  };

  // The async bulk mail job pair (replacing the synchronous outlook_bulk_*
  // act tools) lives in its own module — this file is long enough.
  registerBulkJobTools(server, context, auth);

  // outlook_request_draft_attachment_upload — files reach a composed email
  // via an out-of-band endpoint, never as model-generated base64.
  server.registerTool(
    'outlook_request_draft_attachment_upload',
    {
      title: 'Outlook · Act — Request an upload endpoint for a draft attachment',
      description:
        'Attach a NEW file to an email draft (the draftId from ' +
        'outlook_send_mail_preview/reply/forward previews) — without base64. Returns a ' +
        'short-lived single-use endpoint; send the raw bytes there (curl with the ' +
        'Authorization header, or the returned browser link). Never generate file content ' +
        'as a tool argument.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        draftId: z.string().min(1).describe('Draft message id from a compose preview'),
        filename: z.string().min(1).describe('File name for the attachment'),
        contentType: z.string().describe('MIME type (optional)').optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const draftId = str(args.draftId);
      const filename = str(args.filename);
      if (!draftId || !filename) return errText('draftId and filename are required');

      const slot = await createUploadSlot(
        context,
        'outlook-draft-attachment',
        { draftId },
        { filename, contentType: str(args.contentType) || undefined }
      );
      if (!slot.ok) return errText(slot.error);
      return textResult(slot.instructions);
    }
  );

  server.registerTool(
    'outlook_list_mail_folders',
    {
      title: 'Outlook · Read — List mail folders',
      description:
        'The connected user’s mail folder tree — id, display name, unread/total item counts. ' +
        'Folder ids feed outlook_list_messages and outlook_move_message. Well-known folders ' +
        '(inbox, archive, deleteditems, drafts, sentitems, junkemail) can also be used by name ' +
        'directly without listing first.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        parentFolderId: z
          .string()
          .describe('List this folder’s children instead of the top-level tree')
          .optional(),
        max: z.number().int().min(1).max(200).describe('How many (default 50)').optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const max = typeof args.max === 'number' ? args.max : 50;
      const parentFolderId = str(args.parentFolderId);
      const path = parentFolderId
        ? `/me/mailFolders/${encodeURIComponent(parentFolderId)}/childFolders`
        : '/me/mailFolders';
      const result = await graphGet(
        context,
        access.auth,
        `${path}?$top=${max}&$select=id,displayName,unreadItemCount,totalItemCount,childFolderCount`
      );
      if (!result.ok) return errText(result.error);
      const lines = values(result.body).map((folder) => {
        const unread = typeof folder.unreadItemCount === 'number' ? folder.unreadItemCount : 0;
        const total = typeof folder.totalItemCount === 'number' ? folder.totalItemCount : 0;
        const children = typeof folder.childFolderCount === 'number' ? folder.childFolderCount : 0;
        return (
          `${str(folder.displayName) || '(unnamed)'} — ${unread} unread / ${total} total` +
          (children > 0 ? ` — ${children} subfolder(s)` : '') +
          ` — id: ${str(folder.id)}`
        );
      });
      if (lines.length === 0) return textResult('No folders.');
      return textResult(
        withPresentationHint(
          lines.join('\n'),
          'an indented tree (matching the folder hierarchy) usually reads clearer than a flat ' +
            'list once there are several subfolders.'
        )
      );
    }
  );

  server.registerTool(
    'outlook_list_messages',
    {
      title: 'Outlook · Read — List Outlook messages',
      description:
        'List messages in a mail folder (default: inbox) with previews, newest first or, with ' +
        'order "oldest", oldest first. Message ids feed outlook_get_message.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        folder: z
          .string()
          .describe('Well-known folder name or folder id (default "inbox")')
          .optional(),
        max: z.number().int().min(1).max(50).describe('How many (default 20)').optional(),
        order: z
          .enum(['newest', 'oldest'])
          .describe('newest first (default) or oldest first')
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const folder = str(args.folder) || 'inbox';
      const max = typeof args.max === 'number' ? args.max : 20;
      const direction = args.order === 'oldest' ? 'asc' : 'desc';
      const query =
        `/me/mailFolders/${encodeURIComponent(folder)}/messages` +
        `?$top=${max}&$orderby=receivedDateTime ${direction}` +
        `&$select=id,subject,from,receivedDateTime,bodyPreview,isRead`;
      const result = await graphGet(context, access.auth, query);
      if (!result.ok) return errText(result.error);
      const lines = values(result.body).map(messageLine);
      if (lines.length === 0) return textResult('No messages.');
      return textResult(
        withPresentationHint(
          lines.join('\n\n'),
          'a table (From, Subject, Received, Read) usually scans faster than this flat list, ' +
            'especially with more than a handful of results.'
        )
      );
    }
  );

  server.registerTool(
    'outlook_get_message',
    {
      title: 'Outlook · Read — Get one Outlook message',
      description: 'Fetch a single message by id, with its full body as text.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        messageId: z.string().min(1).describe('Message id from outlook_list_messages'),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const messageId = str(args.messageId);
      if (!messageId) return errText('messageId is required');
      const result = await graphGet(
        context,
        access.auth,
        `/me/messages/${encodeURIComponent(messageId)}` +
          `?$select=id,subject,from,toRecipients,receivedDateTime,body,isRead,flag,categories`
      );
      if (!result.ok) return errText(result.error);
      const message = result.body;
      const to = Array.isArray(message.toRecipients)
        ? message.toRecipients
            .map((entry) => str(rec(rec(entry).emailAddress).address))
            .filter(Boolean)
            .join(', ')
        : '';
      const bodyText = str(rec(message.body).content);
      // A long thread can be a lot of text; cap what one tool call returns.
      const MAX = 60_000;
      const capped =
        bodyText.length > MAX
          ? `${bodyText.slice(0, MAX)}\n\n[…truncated: ${bodyText.length - MAX} more characters]`
          : bodyText;
      const flag = describeFlag(message.flag);
      const categories = Array.isArray(message.categories)
        ? message.categories.filter((c): c is string => typeof c === 'string')
        : [];
      return textResult(
        `Subject: ${str(message.subject) || '(no subject)'}\n` +
          `From: ${senderOf(message)}\nTo: ${to}\nReceived: ${str(message.receivedDateTime)}\n` +
          `Read: ${message.isRead === false ? 'No' : 'Yes'}` +
          (flag ? `\nFlag: ${flag}` : '') +
          (categories.length > 0 ? `\nCategories: ${categories.join(', ')}` : '') +
          '\n\n' +
          capped
      );
    }
  );

  server.registerTool(
    'outlook_list_attachments',
    {
      title: 'Outlook · Read — List a message’s attachments',
      description:
        'List the files attached to ONE message (many: use outlook_bulk_list_attachments) — ' +
        'name, type, size, and the attachment id that ' +
        'feeds outlook_get_attachment. Inline images (embedded signature logos and the like) are ' +
        'hidden by default since they are almost never what someone means by "the attachment"; ' +
        'pass includeInline to see them. Note a message can carry inline images while ' +
        'hasAttachments is false, so an empty result here is meaningful but a false ' +
        'hasAttachments is not.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        messageId: z
          .string()
          .min(1)
          .describe('Message id from outlook_list_messages/outlook_bulk_search_messages'),
        includeInline: z
          .boolean()
          .describe('Include inline/embedded images (default false)')
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const messageId = str(args.messageId);
      if (!messageId) return errText('messageId is required');

      const result = await graphGet(
        context,
        access.auth,
        `/me/messages/${encodeURIComponent(messageId)}/attachments` +
          `?$select=id,name,contentType,size,isInline`
      );
      if (!result.ok) return errText(result.error);
      const all = values(result.body);
      const attachments =
        args.includeInline === true ? all : all.filter((entry) => entry.isInline !== true);
      if (attachments.length === 0) {
        return textResult(
          all.length > 0
            ? `No attachments (${all.length} inline image(s) hidden — pass includeInline to see them).`
            : 'No attachments.'
        );
      }
      return textResult(
        withPresentationHint(
          attachments.map(attachmentLine).join('\n'),
          'a table (Name, Type, Size, id) usually scans faster than this flat list.'
        )
      );
    }
  );

  server.registerTool(
    'outlook_get_attachment',
    {
      title: 'Outlook · Read — Download one attachment',
      description:
        'Fetch an attachment’s content. Plain-text formats (txt, csv, json, xml, yaml, source ' +
        'code) are decoded and returned as readable text. PDF, Word and Excel files are ' +
        'TEXT-EXTRACTED server-side and returned as readable text; PDFs and images are ' +
        'additionally attached as viewable documents where the client supports it, so the ' +
        'pages themselves (tables, charts, layout) can be looked at. Base64 is never ' +
        'returned as text.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        messageId: z.string().min(1).describe('Message id the attachment belongs to'),
        attachmentId: z.string().min(1).describe('Attachment id from outlook_list_attachments'),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const messageId = str(args.messageId);
      if (!messageId) return errText('messageId is required');
      const attachmentId = str(args.attachmentId);
      if (!attachmentId) return errText('attachmentId is required');

      const basePath =
        `/me/messages/${encodeURIComponent(messageId)}` +
        `/attachments/${encodeURIComponent(attachmentId)}`;
      const result = await graphGet(context, access.auth, basePath);
      if (!result.ok) return errText(result.error);
      const attachment = result.body;
      const name = str(attachment.name) || '(unnamed)';
      const contentType = str(attachment.contentType) || 'application/octet-stream';
      const size = typeof attachment.size === 'number' ? attachment.size : 0;
      const kind = attachmentKindOf(attachment);

      // A reference attachment is a link to a cloud file — there are no
      // bytes to fetch here at all.
      if (kind === 'reference') {
        return textResult(
          `"${name}" is a link to a cloud file, not an attached copy — there are no bytes to ` +
            `download through this tool.` +
            (str(attachment.sourceUrl) ? `\nLink: ${str(attachment.sourceUrl)}` : '')
        );
      }

      // An item attachment is an embedded message/event/contact. Re-fetch
      // with the expand Graph requires to see the item itself.
      if (kind === 'item') {
        const expanded = await graphGet(
          context,
          access.auth,
          `${basePath}?$expand=microsoft.graph.itemattachment/item`
        );
        const item = expanded.ok ? rec(rec(expanded.body).item) : {};
        const bodyText = str(rec(item.body).content);
        return textResult(
          `"${name}" is an embedded item (a forwarded message, event, or contact), not a file.\n` +
            (str(item.subject) ? `Subject: ${str(item.subject)}\n` : '') +
            (str(rec(rec(item.from).emailAddress).address)
              ? `From: ${str(rec(rec(item.from).emailAddress).address)}\n`
              : '') +
            (bodyText ? `\n${bodyText.slice(0, ATTACHMENT_TEXT_MAX_CHARS)}` : '')
        );
      }

      const contentBytes = str(attachment.contentBytes);
      if (!contentBytes) {
        return errText(`Graph returned no content for "${name}" (${size} bytes, ${contentType}).`);
      }

      if (isTextualContentType(contentType)) {
        const decoded = Buffer.from(contentBytes, 'base64').toString('utf8');
        const capped =
          decoded.length > ATTACHMENT_TEXT_MAX_CHARS
            ? `${decoded.slice(0, ATTACHMENT_TEXT_MAX_CHARS)}\n\n[…truncated: ${decoded.length - ATTACHMENT_TEXT_MAX_CHARS} more characters]`
            : decoded;
        return textResult(`${name} (${contentType}, ${size} bytes):\n\n${capped}`);
      }

      // Binary formats: NEVER base64-as-text — the model cannot decode it
      // and it burns ~1 token per 2-3 characters saying nothing. Instead:
      // text is EXTRACTED server-side (the same pipeline the document read
      // tools use), and formats a model can look at (PDF pages, images)
      // additionally ride the result's _meta as typed blocks the agent
      // engine feeds to the model as actual pages. MCP clients that ignore
      // _meta still get the extracted text.
      const mediaType = contentType.split(';')[0].trim().toLowerCase();
      const bytes = Buffer.from(contentBytes, 'base64');
      const visual =
        mediaType === 'application/pdf' || RENDERABLE_IMAGE_TYPES.has(mediaType)
          ? bytes.byteLength <= ATTACHMENT_DOCUMENT_MAX_BYTES
          : false;
      const meta = visual
        ? { renkeiDocuments: [{ mediaType, dataBase64: contentBytes, title: name }] }
        : undefined;

      if (RENDERABLE_IMAGE_TYPES.has(mediaType)) {
        // Images carry no text to extract; MCP has a first-class image
        // content type vision clients render for the model directly.
        return {
          content: [
            { type: 'text' as const, text: `${name} (${mediaType}, ${byteSize(size)}), attached:` },
            ...(visual
              ? [{ type: 'image' as const, data: contentBytes, mimeType: mediaType }]
              : []),
          ],
          ...(meta ? { _meta: meta } : {}),
        };
      }

      const extracted = await extractText(bytes, { fileName: name, contentType: mediaType });
      if (!extracted.ok) {
        const because: Record<string, string> = {
          UNSUPPORTED_FORMAT: 'its format cannot be read as text',
          ENCRYPTED: 'it is password protected',
          CORRUPT: 'the file appears to be damaged',
          EMPTY: 'it contains no text',
          INPUT_TOO_LARGE: 'it is too large to parse here',
          EXTRACTION_FAILED: 'the text could not be extracted',
        };
        const reason = because[extracted.err.type] ?? 'unknown reason';
        return {
          content: [
            {
              type: 'text' as const,
              text:
                `Cannot read "${name}" (${mediaType}, ${byteSize(size)}) — ${reason}.` +
                (meta ? ' The document itself is attached for direct viewing.' : ''),
            },
          ],
          ...(meta ? { _meta: meta } : { isError: true as const }),
        };
      }

      const text = extracted.val.text;
      const capped =
        text.length > ATTACHMENT_TEXT_MAX_CHARS
          ? `${text.slice(0, ATTACHMENT_TEXT_MAX_CHARS)}\n\n[…truncated: ${text.length - ATTACHMENT_TEXT_MAX_CHARS} more characters]`
          : text;
      return {
        content: [
          {
            type: 'text' as const,
            text:
              `${name} (${mediaType}, ${byteSize(size)}), extracted text` +
              `${meta ? ' (the document itself is also attached)' : ''}:\n\n${capped}`,
          },
        ],
        ...(meta ? { _meta: meta } : {}),
      };
    }
  );

  server.registerTool(
    'outlook_bulk_list_attachments',
    {
      title: 'Outlook · Read — List attachments across many messages',
      description:
        'List attachment metadata for up to 200 messages in one batched call — pair with ' +
        'outlook_bulk_search_messages(hasAttachments: true) to survey what is attached across a ' +
        'whole set of mail without one call per message. Returns names/types/sizes/ids; use ' +
        'outlook_get_attachment to pull any individual file’s content.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        messageIds: z
          .array(z.string().min(1))
          .min(1)
          .max(200)
          .describe('Message ids, e.g. from outlook_bulk_search_messages'),
        includeInline: z
          .boolean()
          .describe('Include inline/embedded images (default false)')
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const messageIds = Array.isArray(args.messageIds)
        ? args.messageIds.map(String).filter(Boolean)
        : [];
      if (messageIds.length === 0) return errText('messageIds is required');

      const batch = await graphBatch(
        access.auth,
        messageIds.map((id) => ({
          id,
          method: 'GET' as const,
          url:
            `/me/messages/${encodeURIComponent(id)}/attachments` +
            `?$select=id,name,contentType,size,isInline`,
        })),
        { lane: 'interactive' }
      );

      const sections: string[] = [];
      let totalAttachments = 0;
      const failures: string[] = [];
      for (const result of batch.results) {
        if (!result.ok) {
          failures.push(`  • ${result.id}: ${result.error ?? 'unknown error'}`);
          continue;
        }
        const all = values(result.body ?? {});
        const attachments =
          args.includeInline === true ? all : all.filter((entry) => entry.isInline !== true);
        if (attachments.length === 0) continue;
        totalAttachments += attachments.length;
        sections.push(
          `message ${result.id} (${attachments.length}):\n` +
            attachments.map((entry) => `    ${attachmentLine(entry)}`).join('\n')
        );
      }

      if (sections.length === 0) {
        return textResult(
          `No attachments across ${messageIds.length} message(s).` +
            (failures.length > 0 ? `\n\nFailed to read:\n${failures.join('\n')}` : '')
        );
      }
      const footer =
        `\n\n${totalAttachments} attachment(s) across ${sections.length} of ` +
        `${messageIds.length} message(s).` +
        (failures.length > 0 ? `\n\nFailed to read:\n${failures.join('\n')}` : '');
      return textResult(
        withPresentationHint(
          sections.join('\n\n') + footer,
          'a table (Message, Attachment, Type, Size, id) usually scans faster than this flat list.'
        )
      );
    }
  );

  server.registerTool(
    'outlook_search_messages',
    {
      title: 'Outlook · Read — Search Outlook messages',
      description:
        'Full-text search across the connected mailbox ($search): subjects, bodies, senders.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        query: z.string().min(1).describe('Search terms, e.g. "quarterly report from:dana"'),
        max: z.number().int().min(1).max(50).describe('How many (default 20)').optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const query = str(args.query);
      if (!query) return errText('query is required');
      const max = typeof args.max === 'number' ? args.max : 20;
      const result = await graphGet(
        context,
        access.auth,
        `/me/messages?$search=${encodeURIComponent(`"${query.replace(/"/g, '')}"`)}` +
          `&$top=${max}&$select=id,subject,from,receivedDateTime,bodyPreview,isRead`
      );
      if (!result.ok) return errText(result.error);
      const lines = values(result.body).map(messageLine);
      if (lines.length === 0) return textResult('No matches.');
      return textResult(
        withPresentationHint(
          lines.join('\n\n'),
          'a table (From, Subject, Received, Read) usually scans faster than this flat list, ' +
            'especially with more than a handful of results.'
        )
      );
    }
  );

  server.registerTool(
    'outlook_bulk_search_messages',
    {
      title: 'Outlook · Read — Bulk search/filter messages (paged)',
      description:
        'Structured search across the mailbox (or one folder) — read/unread, flag status, ' +
        'categories, sender or sender domain, subject substring, attachments, received-date ' +
        'range, newest or oldest first — with paging via pageToken. Built to feed outlook_start_bulk_mail_job: search here for the ' +
        'messages you mean, then submit their ids (or these same filters) as one async job. Two ' +
        'modes worth ' +
        'reaching for on a big cleanup: countOnly sizes a category (with top-sender and ' +
        'top-domain breakdowns) before you commit, and groupBySender collapses a page into per-sender groups ' +
        'so automated noise is obvious without reading every subject line. For a freetext query ' +
        'instead of structured filters, use outlook_search_messages.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        folder: z
          .string()
          .describe('Well-known folder name or folder id (default: entire mailbox)')
          .optional(),
        isRead: z.boolean().describe('Only read (true) or unread (false) messages').optional(),
        flagStatus: z
          .enum(['flagged', 'complete', 'notFlagged'])
          .describe('Only messages with this flag status')
          .optional(),
        categories: z
          .array(z.string().min(1))
          .describe('Only messages carrying ALL of these categories')
          .optional(),
        hasAttachments: z
          .boolean()
          .describe('Only messages with (true) or without (false) attachments')
          .optional(),
        from: z.string().describe('Only messages from this exact sender address').optional(),
        fromDomain: z
          .string()
          .describe(
            'Only messages from this sender domain, e.g. "example.com" (subdomains such as ' +
              'mail.example.com match too). Applied after fetching, exactly as `to`: pair it ' +
              'with a folder or received-date range to reach further back.'
          )
          .optional(),
        to: z
          .string()
          .describe(
            'Only messages with this exact address on the To line. Applied after fetching — ' +
              'Exchange cannot filter recipient collections at all — so it scans several pages ' +
              'and reaches only as far back as the scan budget allows. Narrow it with folder ' +
              '(e.g. sentitems) or a received-date range for anything older.'
          )
          .optional(),
        cc: z
          .string()
          .describe(
            'Only messages with this exact address on the Cc line. Applied after ' +
              'fetching, exactly as `to`.'
          )
          .optional(),
        subjectContains: z
          .string()
          .describe(
            'Case-insensitive subject substring. Applied after fetching (Graph cannot filter ' +
              'mail subjects server-side), so it scans several pages to fill one page of matches.'
          )
          .optional(),
        receivedAfter: z
          .string()
          .describe('ISO-8601 — only messages received on/after this time')
          .optional(),
        receivedBefore: z
          .string()
          .describe('ISO-8601 — only messages received before this time')
          .optional(),
        order: z
          .enum(['newest', 'oldest'])
          .describe('newest first (default), or oldest first to work through a backlog in order')
          .optional(),
        countOnly: z
          .boolean()
          .describe(
            'Dry run: report how many messages match (and the top senders) without listing them ' +
              '— use this to size a cleanup before committing to it'
          )
          .optional(),
        groupBySender: z
          .boolean()
          .describe(
            'Group the results by sender with per-sender counts instead of listing each message ' +
              '— makes it far easier to spot automated/noise senders in a large unread pile'
          )
          .optional(),
        max: z
          .number()
          .int()
          .min(1)
          .max(100)
          .describe(
            'Page size (default 25). With subjectContains a page may come back slightly over ' +
              'this, because every match found while scanning is returned rather than dropped.'
          )
          .optional(),
        pageToken: z
          .string()
          .describe(
            'Continue from a previous call’s nextPageToken — ignores every other filter when set'
          )
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);

      const max = typeof args.max === 'number' ? args.max : 25;
      const countOnly = args.countOnly === true;
      const groupBySender = args.groupBySender === true;
      const pageToken = str(args.pageToken);

      // The clause builder is shared with the worker's mail bulk jobs —
      // filter shape, InefficientFilter-safe ordering, and the client-side
      // matcher all live in @renkei/connector-microsoft now.
      const searchFilters = mailSearchFiltersOf(args);
      // Anything Exchange cannot apply is applied after fetching, which is
      // what makes a page thin and the scan long.
      const scanning = hasClientSideFilter(searchFilters);
      const select = clientSideSelect(
        searchFilters,
        'id,subject,from,receivedDateTime,isRead,flag,categories'
      );
      const buildQuery = (top: number, withCount: boolean): string =>
        buildMailQueryPath(searchFilters, { top, withCount, select });

      // ---- dry run: a total, plus who it's from, without listing anything.
      if (countOnly) {
        // With no client-side filter Graph can answer the count itself in
        // one call ($count is supported on mail, unlike ConsistencyLevel,
        // which is a directory-objects-only feature and is deliberately not
        // sent). A sender breakdown still needs real rows, so scan for it.
        const senderCounts = new Map<string, { label: string; count: number }>();
        const domainCounts = new Map<string, number>();
        let scanned = 0;
        let matched = 0;
        let serverTotal: number | null = null;
        let next: string | null = buildQuery(100, true);
        for (let page = 0; page < COUNT_SCAN_PAGE_BUDGET && next; page += 1) {
          const result = await graphGet(context, access.auth, next);
          if (!result.ok) return errText(result.error);
          if (serverTotal === null && typeof result.body['@odata.count'] === 'number') {
            serverTotal = result.body['@odata.count'];
          }
          for (const message of values(result.body)) {
            scanned += 1;
            if (!matchesClientSide(message, searchFilters)) continue;
            matched += 1;
            const key = senderKeyOf(message);
            const existing = senderCounts.get(key);
            if (existing) existing.count += 1;
            else senderCounts.set(key, { label: senderLabelOf(message), count: 1 });
            const domain = senderDomainOf(message);
            if (domain) domainCounts.set(domain, (domainCounts.get(domain) ?? 0) + 1);
          }
          const nextLink = str(result.body['@odata.nextLink']);
          next = nextLink ? nextLink.replace(GRAPH_BASE_URL, '') : null;
        }

        const exhausted = next === null;
        const headline = scanning
          ? `${matched} match${matched === 1 ? '' : 'es'} among the ${scanned} message(s) scanned` +
            (exhausted ? '.' : ' so far (scan limit reached — there may be more).')
          : serverTotal !== null
            ? `${serverTotal} message(s) match.`
            : `${matched} message(s) match` + (exhausted ? '.' : ' so far (scan limit reached).');

        const topSenders = [...senderCounts.values()]
          .sort((a, b) => b.count - a.count)
          .slice(0, 25)
          .map((entry) => `  ${entry.count} — ${entry.label}`);
        const topDomains = [...domainCounts.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, 15)
          .map(([domain, count]) => `  ${count} — ${domain}`);
        const within = exhausted ? '' : ' (within the scanned pages)';
        const sections = [headline];
        if (topSenders.length > 0) sections.push(`Top senders${within}:\n${topSenders.join('\n')}`);
        if (topDomains.length > 0) sections.push(`Top domains${within}:\n${topDomains.join('\n')}`);
        return textResult(sections.join('\n\n'));
      }

      // ---- listing mode.
      // A client-side filter can throw away most of a page, so keep pulling
      // pages until one page's worth of MATCHES is collected (or the scan
      // budget runs out). With nothing to match after fetching this is a
      // single call and the loop exits immediately.
      //
      // Every match in a page we fetched is kept, even once `max` is met, so
      // a scan can return a little more than the page size asked for. That
      // is deliberate and it is a bug fix: capping mid-page used to DISCARD
      // the rest of that page's matches and then hand back a pageToken
      // pointing at the page AFTER it, so those messages were unreachable by
      // any later call. Since `next` always advances a whole page, keeping
      // the whole page is what makes the continuation honest.
      const collected: Record<string, unknown>[] = [];
      let scanned = 0;
      let next: string | null = pageToken || buildQuery(scanning ? 100 : max, false);
      let pagesFetched = 0;
      const pageBudget = scanning ? SUBJECT_SCAN_PAGE_BUDGET : 1;

      while (next && collected.length < max && pagesFetched < pageBudget) {
        const result = await graphGet(context, access.auth, next);
        if (!result.ok) return errText(result.error);
        pagesFetched += 1;
        for (const message of values(result.body)) {
          scanned += 1;
          if (!matchesClientSide(message, searchFilters)) continue;
          collected.push(message);
        }
        const nextLink = str(result.body['@odata.nextLink']);
        next = nextLink ? nextLink.replace(GRAPH_BASE_URL, '') : null;
      }

      if (collected.length === 0) {
        return textResult(
          scanning
            ? `No messages match (scanned ${scanned}).` +
                (next ? ' Scan limit reached — pass pageToken to keep looking.' : '')
            : 'No messages match.'
        );
      }

      const footerParts = [`${collected.length} message(s)`];
      if (scanning) footerParts.push(`matched out of ${scanned} scanned`);
      footerParts.push(next ? `more available, pass pageToken: ${next}` : 'no more pages');
      const footer = `\n\n${footerParts.join(' — ')}`;

      if (groupBySender) {
        const bySender = new Map<string, { label: string; messages: Record<string, unknown>[] }>();
        for (const message of collected) {
          const key = senderKeyOf(message);
          const bucket = bySender.get(key);
          if (bucket) bucket.messages.push(message);
          else bySender.set(key, { label: senderLabelOf(message), messages: [message] });
        }
        const groups = [...bySender.values()]
          .sort((a, b) => b.messages.length - a.messages.length)
          .map((group) => {
            const subjects = group.messages
              .map(
                (message) =>
                  `    ${str(message.subject) || '(no subject)'} — id: ${str(message.id)}`
              )
              .join('\n');
            return `${group.label} (${group.messages.length}):\n${subjects}`;
          });
        return textResult(
          withPresentationHint(
            groups.join('\n\n') + footer,
            'grouping stays useful in the reply — a section per sender (or a table with a Sender ' +
              'column) makes automated senders obvious at a glance.'
          )
        );
      }

      return textResult(
        withPresentationHint(
          collected.map(bulkSearchLine).join('\n') + footer,
          'a table (Subject, From, Received, Read, Flag, Categories, id) usually scans faster ' +
            'than this flat list.'
        )
      );
    }
  );

  server.registerTool(
    'outlook_list_events',
    {
      title: 'Outlook · Read — List Outlook calendar events',
      description:
        'The connected user’s calendar in a time window (default: last 7 days through the next ' +
        '30), expanded from recurrences: each occurrence of a recurring event is listed with ' +
        'its own id, and names the series it belongs to (the series id is what changes or ' +
        'cancels the whole series). Event ids feed outlook_get_event. When presenting the ' +
        'result, consider a calendar-like layout (a day-by-day agenda, or a small table of ' +
        'day/time/subject) rather than a flat list — usually easier to scan than plain text, ' +
        'especially across more than a few days.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        from: z
          .string()
          .describe(
            'ISO start of the window, in timezone unless it says otherwise (default: 7 days ago)'
          )
          .optional(),
        to: z
          .string()
          .describe('ISO end of the window, likewise (default: 30 days ahead)')
          .optional(),
        timezone: z.string().describe(CALENDAR_ZONE_HINT).optional(),
        max: z.number().int().min(1).max(100).describe('How many (default 25)').optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const timezone = await calendarZone(context, str(args.timezone));
      if (!timezone) return errText(`"${str(args.timezone)}" is not a time zone name.`);
      const from =
        windowInstant(str(args.from), timezone) ||
        new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
      const to =
        windowInstant(str(args.to), timezone) ||
        new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
      const max = typeof args.max === 'number' ? args.max : 25;
      const result = await graphGet(
        context,
        access.auth,
        `/me/calendarView?startDateTime=${encodeURIComponent(from)}&endDateTime=${encodeURIComponent(to)}` +
          `&$top=${max}&$orderby=start/dateTime` +
          `&$select=id,subject,start,end,isAllDay,organizer,location,type,seriesMasterId`,
        timesIn(timezone)
      );
      if (!result.ok) return errText(result.error);
      const lines = values(result.body).map(eventLine);
      if (lines.length === 0) return textResult('No events in that window.');
      return textResult(
        withPresentationHint(
          lines.join('\n'),
          'this reads better to a person as a calendar layout — a day-by-day agenda, or a table ' +
            'of day/time/subject — than as this flat list.'
        )
      );
    }
  );

  server.registerTool(
    'outlook_get_event',
    {
      title: 'Outlook · Read — Get one Outlook calendar event',
      description:
        'Fetch a single event by id, with attendees and its body as text — and, for a ' +
        'recurring event, how it repeats and the id of the series.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        eventId: z.string().min(1).describe('Event id from outlook_list_events'),
        timezone: z.string().describe(CALENDAR_ZONE_HINT).optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const eventId = str(args.eventId);
      if (!eventId) return errText('eventId is required');
      const timezone = await calendarZone(context, str(args.timezone));
      if (!timezone) return errText(`"${str(args.timezone)}" is not a time zone name.`);
      const result = await graphGet(
        context,
        access.auth,
        `/me/events/${encodeURIComponent(eventId)}` +
          `?$select=id,subject,start,end,isAllDay,organizer,location,attendees,body,webLink,type,seriesMasterId,recurrence`,
        timesIn(timezone)
      );
      if (!result.ok) return errText(result.error);
      const event = result.body;
      const attendees = Array.isArray(event.attendees)
        ? event.attendees
            .map((entry) => str(rec(rec(entry).emailAddress).address))
            .filter(Boolean)
            .join(', ')
        : '';
      const repeats =
        event.type === 'seriesMaster' ? describeGraphRecurrence(event.recurrence) : null;
      return textResult(
        `${eventLine(event)}\nAttendees: ${attendees || '(none listed)'}\n` +
          (repeats ? `Repeats: ${repeats}\n` : '') +
          `\n` +
          str(rec(event.body).content).slice(0, 20_000)
      );
    }
  );

  server.registerTool(
    'outlook_list_task_lists',
    {
      title: 'Outlook · Read — List Microsoft To Do lists',
      description: 'The connected user’s To Do task lists. List ids feed outlook_list_tasks.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({}),
    },
    async () => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const result = await graphGet(context, access.auth, '/me/todo/lists');
      if (!result.ok) return errText(result.error);
      const lines = values(result.body).map(
        (list) => `${str(list.displayName) || '(unnamed)'} — id: ${str(list.id)}`
      );
      return textResult(lines.length === 0 ? 'No task lists.' : lines.join('\n'));
    }
  );

  server.registerTool(
    'outlook_list_tasks',
    {
      title: 'Outlook · Read — List Microsoft To Do tasks',
      description: 'Tasks in one To Do list, optionally filtered by status.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        listId: z.string().min(1).describe('List id from outlook_list_task_lists'),
        status: z
          .enum(['notStarted', 'inProgress', 'completed'])
          .describe('Only tasks with this status')
          .optional(),
        max: z.number().int().min(1).max(100).describe('How many (default 25)').optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const listId = str(args.listId);
      if (!listId) return errText('listId is required');
      const max = typeof args.max === 'number' ? args.max : 25;
      const status = str(args.status);
      const filter = status ? `&$filter=status eq '${status}'` : '';
      const result = await graphGet(
        context,
        access.auth,
        `/me/todo/lists/${encodeURIComponent(listId)}/tasks?$top=${max}${filter}`
      );
      if (!result.ok) return errText(result.error);
      const lines = values(result.body).map((task) => {
        const due = str(rec(task.dueDateTime).dateTime);
        return (
          `[${str(task.status)}] ${str(task.title) || '(untitled)'}` +
          (due ? ` — due ${due}` : '') +
          ` — id: ${str(task.id)}`
        );
      });
      if (lines.length === 0) return textResult('No tasks.');
      return textResult(
        withPresentationHint(
          lines.join('\n'),
          'a checklist grouped by status (or sorted by due date) usually reads clearer than this ' +
            'flat list.'
        )
      );
    }
  );

  server.registerTool(
    'outlook_search_users',
    {
      title: 'Outlook · Read — Search the employee directory',
      description:
        'Search the organization’s live directory by name or email: title, department, ' +
        'location, email, phone. This is the source of truth for who someone is — prefer it ' +
        'over search_knowledge or guessing from a document, message or file when a task needs ' +
        'a colleague’s profile or contact details, since those may be stale or incomplete. ' +
        'Takes one query or several at once (an array) — look up an entire list of names or ' +
        'emails in a single call instead of one call per person. Ids/UPNs feed outlook_get_user ' +
        'for manager and direct reports.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        query: z
          .union([z.string().min(1), z.array(z.string().min(1)).min(1)])
          .describe(
            'A name or email fragment, e.g. "dana" or "dana@corp"; or an array of several ' +
              '(e.g. ["dana", "sam lee", "pat@corp.com"]) to look up multiple people at once'
          ),
        max: z
          .number()
          .int()
          .min(1)
          .max(100)
          .describe('How many total, across all queries (default 15 per query)')
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const queries = (Array.isArray(args.query) ? args.query : [args.query])
        .map((query: unknown) => str(query))
        .filter((query: string) => query.replace(/"/g, '').trim());
      if (queries.length === 0) return errText('query is required');
      const max = typeof args.max === 'number' ? args.max : Math.min(100, 15 * queries.length);
      const found = await searchDirectoryUsers(context, access.auth, queries, max);
      if (typeof found === 'string') return errText(found);
      const lines = found.map((user) => `${userLine(user)} — id: ${str(user.id)}`);
      if (lines.length === 0) return textResult('No directory matches.');
      return textResult(
        withPresentationHint(
          lines.join('\n'),
          'a table (Name, Title, Department, Email) usually scans faster than this flat list.'
        )
      );
    }
  );

  server.registerTool(
    'outlook_get_user',
    {
      title: 'Outlook · Read — Get one directory entry',
      description:
        'One person from the organization directory, with their manager and direct reports — ' +
        'the org-chart view around them.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        user: z.string().min(1).describe('User id or UPN/email from outlook_search_users'),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const user = str(args.user);
      if (!user) return errText('user is required');
      const encoded = encodeURIComponent(user);

      const profile = await graphGet(context, access.auth, `/users/${encoded}?${USER_SELECT}`);
      if (!profile.ok) return errText(profile.error);

      // Manager and reports are separate calls; either may legitimately be
      // empty (the CEO, a leaf IC) — absence is an answer, not an error.
      const [manager, reports] = await Promise.all([
        graphGet(context, access.auth, `/users/${encoded}/manager?${USER_SELECT}`),
        graphGet(context, access.auth, `/users/${encoded}/directReports?${USER_SELECT}`),
      ]);

      const lines = [userLine(profile.body)];
      lines.push('', manager.ok ? `Manager: ${userLine(manager.body)}` : 'Manager: (none listed)');
      const reportLines = reports.ok ? values(reports.body).map(userLine) : [];
      lines.push(
        '',
        reportLines.length > 0
          ? `Direct reports (${reportLines.length}):\n${reportLines.map((line) => `  • ${line}`).join('\n')}`
          : 'Direct reports: (none)'
      );
      const body = lines.join('\n');
      return textResult(
        reportLines.length > 3
          ? withPresentationHint(
              body,
              'a small org-chart layout (manager above, direct reports below) usually reads ' +
                'clearer than this flat list once there are several reports.'
            )
          : body
      );
    }
  );

  server.registerTool(
    'outlook_list_groups',
    {
      title: 'Outlook · Read — List groups & mailing lists',
      description:
        'Microsoft 365 groups, distribution lists and security groups in the organization, ' +
        'with their email addresses. Group ids feed outlook_list_group_members.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        query: z.string().describe('Narrow by name fragment').optional(),
        mailingListsOnly: z
          .boolean()
          .describe('Only mail-enabled groups (default false)')
          .optional(),
        max: z.number().int().min(1).max(100).describe('How many (default 25)').optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const max = typeof args.max === 'number' ? args.max : 25;
      const parts = [
        `$top=${max}`,
        '$count=true',
        '$select=id,displayName,mail,description,groupTypes,mailEnabled,securityEnabled',
      ];
      const query = str(args.query).replace(/"/g, '');
      if (query) parts.push(`$search=${encodeURIComponent(`"displayName:${query}"`)}`);
      if (args.mailingListsOnly === true) parts.push('$filter=mailEnabled eq true');
      const result = await graphGet(
        context,
        access.auth,
        `/groups?${parts.join('&')}`,
        DIRECTORY_SEARCH_HEADERS
      );
      if (!result.ok) return errText(result.error);
      const lines = values(result.body).map(
        (group) =>
          `${str(group.displayName) || '(unnamed)'} — ${groupKind(group)}` +
          (str(group.mail) ? ` — ${str(group.mail)}` : '') +
          (str(group.description) ? ` — ${str(group.description).slice(0, 120)}` : '') +
          ` — id: ${str(group.id)}`
      );
      if (lines.length === 0) return textResult('No groups.');
      return textResult(
        withPresentationHint(
          lines.join('\n'),
          'a table (Name, Type, Email) usually scans faster than this flat list.'
        )
      );
    }
  );

  server.registerTool(
    'outlook_list_group_members',
    {
      title: 'Outlook · Read — List members of a group',
      description: 'Who is in a group or on a mailing list, with titles and emails.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        groupId: z.string().min(1).describe('Group id from outlook_list_groups'),
        max: z.number().int().min(1).max(200).describe('How many (default 50)').optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const groupId = str(args.groupId);
      if (!groupId) return errText('groupId is required');
      const max = typeof args.max === 'number' ? args.max : 50;
      const result = await graphGet(
        context,
        access.auth,
        `/groups/${encodeURIComponent(groupId)}/members?$top=${max}&${USER_SELECT}`
      );
      if (!result.ok) return errText(result.error);
      const lines = values(result.body).map(userLine);
      if (lines.length === 0) return textResult('No members.');
      return textResult(
        withPresentationHint(
          lines.join('\n'),
          'a table (Name, Title, Email) usually scans faster than this flat list.'
        )
      );
    }
  );

  server.registerTool(
    'outlook_send_mail',
    {
      title: 'Outlook · Act — Send an email',
      description:
        'Send an email as the connected user — e.g. a summary assembled with the other tools. ' +
        'Pass sendAt to schedule it for later. Markdown body, rendered to HTML. This speaks AS ' +
        'the user, so only send what they asked to send.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        to: z.array(z.string().min(1)).min(1).describe('Recipient email addresses'),
        cc: z.array(z.string().min(1)).describe('CC email addresses').optional(),
        subject: z.string().min(1).describe('Subject line'),
        body: z.string().min(1).describe(BODY_MARKDOWN_HINT),
        sendAt: z.string().describe(SEND_AT_HINT).optional(),
        ...attachEventsInput,
        ...attachFilesInput,
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const to = Array.isArray(args.to) ? args.to.map(String).filter(Boolean) : [];
      if (to.length === 0) return errText('to is required');
      const cc = Array.isArray(args.cc) ? args.cc.map(String).filter(Boolean) : [];
      const recipient = (address: string) => ({ emailAddress: { address } });
      const schedule = parseSendAt(args.sendAt);
      if (!schedule.ok) return errText(schedule.error);
      const attached = await eventAttachments(
        context,
        access.auth,
        eventIdsOf(args.attachEventIds)
      );
      if (!attached.ok) return errText(attached.error);
      const files = await filesOf(context, access.auth, args);
      if (!files.ok) return errText(files.error);
      // sendMail takes the whole message in one request, and no draft
      // exists to upload a larger file to.
      const copiedBytes = files.copies.reduce((sum, file) => sum + file.bytes.byteLength, 0);
      if (copiedBytes > MESSAGE_ATTACHMENT_INLINE_MAX) {
        return errText(
          'Copies over 3 MB cannot go on a direct send. Use outlook_send_mail_preview, or ' +
            'leave attachAs out to share the files as links. Nothing was sent.'
        );
      }
      const attachments = [...attached.attachments, ...files.copies.map(inlineAttachment)];

      const result = await graphPost(context, access.auth, '/me/sendMail', {
        message: {
          subject: str(args.subject),
          body: {
            contentType: 'HTML',
            content: markdownToHtml(withSharedFiles(str(args.body), files.links)),
          },
          toRecipients: to.map(recipient),
          ...(cc.length > 0 ? { ccRecipients: cc.map(recipient) } : {}),
          ...(schedule.at ? deferredSendProperties(schedule.at) : {}),
          ...(attachments.length > 0 ? { attachments } : {}),
        },
        saveToSentItems: true,
      });
      if (!result.ok) return errText(result.error);
      logger.info('{caller} {did} a mail to {recipients} recipient(s)', {
        component: 'mcp/tool',
        ...callerFields(context),
        did: schedule.at ? 'scheduled' : 'sent',
        sendAt: schedule.at ?? undefined,
        recipients: to.length + cc.length,
        attachedEvents: attached.events.length,
        attachedFiles: files.copies.length,
        sharedFiles: files.links.length,
      });
      /*
        The subject, and NO link — the one send in this file that cannot
        offer one.

        `/me/sendMail` answers 202 with an empty body, so there is no id to
        link to. Drafting first (POST /me/messages, then /send) WOULD yield
        a webLink, and it is tempting because reply/reply-all/forward
        already work that way — but creating a message resource needs
        Mail.ReadWrite, and this tool stands on Mail.Send alone (see
        `outlookScopeFor`, and `MICROSOFT_SCOPE_OPTIONS`, where
        Mail.ReadWrite is off by default and warns that anyone already
        connected must reconnect to gain it). Buying a link with a 403 for
        every default grant is not a trade worth making.

        Hunting Sent Items for the message afterwards is the other tempting
        option and is worse: sendMail is asynchronous, so the match is
        racy, and a notification linking to somebody else's email is the
        exact failure this module refuses to risk.

        The subject still goes in, because it is not inferred from anything
        — it is what the caller asked to send. "Sent an email" alone tells
        you nothing; "Sent an email “Q3 invoice follow-up”" tells you what
        happened even without somewhere to click.
      */
      return {
        ...textResult(
          (schedule.at
            ? `Scheduled for ${schedule.at} (UTC) to ${[...to, ...cc].join(', ')}. It sits in ` +
              `Outlook's Outbox until then.`
            : `Sent to ${[...to, ...cc].join(', ')}.`) + attachedText(attached.events, files)
        ),
        _meta: sentMailMeta({ webLink: '', subject: str(args.subject) }),
      };
    }
  );

  server.registerTool(
    'outlook_reply_message',
    {
      title: 'Outlook · Act — Reply to an email',
      description:
        'Reply to the sender of a message the connected user received. Graph auto-populates ' +
        'the sender as recipient and handles subject/threading/quoting — additionalTo/cc/bcc ' +
        'add more people beyond that if the user asked for it. Only send what they asked to send.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        messageId: z
          .string()
          .min(1)
          .describe('Message id from outlook_list_messages/outlook_get_message'),
        comment: z.string().min(1).describe(REPLY_MARKDOWN_HINT),
        additionalTo: z
          .array(z.string().min(1))
          .describe('Extra "to" addresses beyond the original sender')
          .optional(),
        cc: z.array(z.string().min(1)).describe('CC addresses to add').optional(),
        bcc: z.array(z.string().min(1)).describe('BCC addresses to add').optional(),
        sendAt: z.string().describe(SEND_AT_HINT).optional(),
        ...attachEventsInput,
        ...attachFilesInput,
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const messageId = str(args.messageId);
      if (!messageId) return errText('messageId is required');
      const schedule = parseSendAt(args.sendAt);
      if (!schedule.ok) return errText(schedule.error);
      const comment = str(args.comment);
      if (!comment) return errText('comment is required');
      const additionalTo = Array.isArray(args.additionalTo)
        ? args.additionalTo.map(String).filter(Boolean)
        : [];
      const cc = Array.isArray(args.cc) ? args.cc.map(String).filter(Boolean) : [];
      const bcc = Array.isArray(args.bcc) ? args.bcc.map(String).filter(Boolean) : [];
      const attached = await eventAttachments(
        context,
        access.auth,
        eventIdsOf(args.attachEventIds)
      );
      if (!attached.ok) return errText(attached.error);
      const files = await filesOf(context, access.auth, args);
      if (!files.ok) return errText(files.error);

      const result = await sendDraftAction(
        context,
        access.auth,
        messageId,
        'createReply',
        {
          comment: withSharedFiles(comment, files.links),
          additionalTo,
          cc,
          bcc,
          attachments: attached.attachments,
          files: files.copies,
        },
        schedule.at
      );
      if (!result.ok) return errText(result.error);
      logger.info('{caller} {did} a reply to a mail', {
        component: 'mcp/tool',
        ...callerFields(context),
        did: schedule.at ? 'scheduled' : 'sent',
        sendAt: schedule.at ?? undefined,
        messageId,
      });
      return {
        ...textResult(
          (schedule.at ? `Reply scheduled for ${schedule.at} (UTC).` : 'Reply sent.') +
            (additionalTo.length > 0 ? ` Also to: ${additionalTo.join(', ')}.` : '') +
            (cc.length > 0 ? ` Cc: ${cc.join(', ')}.` : '') +
            (bcc.length > 0 ? ` Bcc: ${bcc.join(', ')}.` : '') +
            attachedText(attached.events, files)
        ),
        _meta: sentMailMeta(result),
      };
    }
  );

  server.registerTool(
    'outlook_reply_all_message',
    {
      title: 'Outlook · Act — Reply all to an email',
      description:
        'Reply to everyone on a message the connected user received (sender and all other ' +
        'recipients). Graph auto-populates that full set and handles subject/threading/quoting ' +
        '— additionalTo/cc/bcc add more people beyond that if the user asked for it. Only send ' +
        'what they asked to send.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        messageId: z
          .string()
          .min(1)
          .describe('Message id from outlook_list_messages/outlook_get_message'),
        comment: z.string().min(1).describe(REPLY_MARKDOWN_HINT),
        additionalTo: z
          .array(z.string().min(1))
          .describe('Extra "to" addresses beyond the original sender/recipients')
          .optional(),
        cc: z.array(z.string().min(1)).describe('CC addresses to add').optional(),
        bcc: z.array(z.string().min(1)).describe('BCC addresses to add').optional(),
        sendAt: z.string().describe(SEND_AT_HINT).optional(),
        ...attachEventsInput,
        ...attachFilesInput,
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const messageId = str(args.messageId);
      if (!messageId) return errText('messageId is required');
      const schedule = parseSendAt(args.sendAt);
      if (!schedule.ok) return errText(schedule.error);
      const comment = str(args.comment);
      if (!comment) return errText('comment is required');
      const additionalTo = Array.isArray(args.additionalTo)
        ? args.additionalTo.map(String).filter(Boolean)
        : [];
      const cc = Array.isArray(args.cc) ? args.cc.map(String).filter(Boolean) : [];
      const bcc = Array.isArray(args.bcc) ? args.bcc.map(String).filter(Boolean) : [];
      const attached = await eventAttachments(
        context,
        access.auth,
        eventIdsOf(args.attachEventIds)
      );
      if (!attached.ok) return errText(attached.error);
      const files = await filesOf(context, access.auth, args);
      if (!files.ok) return errText(files.error);

      const result = await sendDraftAction(
        context,
        access.auth,
        messageId,
        'createReplyAll',
        {
          comment: withSharedFiles(comment, files.links),
          additionalTo,
          cc,
          bcc,
          attachments: attached.attachments,
          files: files.copies,
        },
        schedule.at
      );
      if (!result.ok) return errText(result.error);
      logger.info('{caller} {did} a reply-all to a mail', {
        component: 'mcp/tool',
        ...callerFields(context),
        did: schedule.at ? 'scheduled' : 'sent',
        sendAt: schedule.at ?? undefined,
        messageId,
      });
      return {
        ...textResult(
          (schedule.at ? `Reply-all scheduled for ${schedule.at} (UTC).` : 'Reply-all sent.') +
            (additionalTo.length > 0 ? ` Also to: ${additionalTo.join(', ')}.` : '') +
            (cc.length > 0 ? ` Cc: ${cc.join(', ')}.` : '') +
            (bcc.length > 0 ? ` Bcc: ${bcc.join(', ')}.` : '') +
            attachedText(attached.events, files)
        ),
        _meta: sentMailMeta(result),
      };
    }
  );

  server.registerTool(
    'outlook_forward_message',
    {
      title: 'Outlook · Act — Forward an email',
      description:
        'Forward a message the connected user received to new recipients, with an optional ' +
        'note. Unlike reply, Graph auto-populates no recipients for a forward — "to" is ' +
        'required. Only send what they asked to send.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        messageId: z
          .string()
          .min(1)
          .describe('Message id from outlook_list_messages/outlook_get_message'),
        to: z.array(z.string().min(1)).min(1).describe('Recipient email addresses'),
        comment: z.string().describe(FORWARD_NOTE_HINT).optional(),
        cc: z.array(z.string().min(1)).describe('CC addresses').optional(),
        bcc: z.array(z.string().min(1)).describe('BCC addresses').optional(),
        sendAt: z.string().describe(SEND_AT_HINT).optional(),
        ...attachEventsInput,
        ...attachFilesInput,
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const messageId = str(args.messageId);
      if (!messageId) return errText('messageId is required');
      const schedule = parseSendAt(args.sendAt);
      if (!schedule.ok) return errText(schedule.error);
      const to = Array.isArray(args.to) ? args.to.map(String).filter(Boolean) : [];
      if (to.length === 0) return errText('to is required');
      const cc = Array.isArray(args.cc) ? args.cc.map(String).filter(Boolean) : [];
      const bcc = Array.isArray(args.bcc) ? args.bcc.map(String).filter(Boolean) : [];
      const attached = await eventAttachments(
        context,
        access.auth,
        eventIdsOf(args.attachEventIds)
      );
      if (!attached.ok) return errText(attached.error);
      const files = await filesOf(context, access.auth, args);
      if (!files.ok) return errText(files.error);

      const result = await sendDraftAction(
        context,
        access.auth,
        messageId,
        'createForward',
        {
          comment: withSharedFiles(str(args.comment), files.links) || undefined,
          additionalTo: to,
          cc,
          bcc,
          attachments: attached.attachments,
          files: files.copies,
        },
        schedule.at
      );
      if (!result.ok) return errText(result.error);
      logger.info('{caller} {did} a forward of a mail to {recipients} recipient(s)', {
        component: 'mcp/tool',
        ...callerFields(context),
        did: schedule.at ? 'scheduled' : 'sent',
        sendAt: schedule.at ?? undefined,
        recipients: to.length + cc.length + bcc.length,
        messageId,
      });
      return {
        ...textResult(
          (schedule.at
            ? `Forward scheduled for ${schedule.at} (UTC) to ${to.join(', ')}.`
            : `Forwarded to ${to.join(', ')}.`) +
            (cc.length > 0 ? ` Cc: ${cc.join(', ')}.` : '') +
            (bcc.length > 0 ? ` Bcc: ${bcc.join(', ')}.` : '') +
            attachedText(attached.events, files)
        ),
        _meta: sentMailMeta(result),
      };
    }
  );

  // ——— Interactive previews (MCP Apps) ————————————————————————————————
  // Each preview tool creates a REAL Graph draft and binds its result to the
  // email card (ui://widget/email-compose.html): the user sees exactly what
  // Graph will send and the card's buttons run the app-only confirm tools
  // below. On a host without MCP Apps support the draft still exists — the
  // text result says so, and the user can send it from Outlook's Drafts.

  const previewResultText = (
    draft: DraftInfo,
    what: string,
    scheduledAt: string | null = null,
    events: EventAttachments['events'] = [],
    files?: FileAttachments
  ) =>
    `${what} is drafted and awaiting the user's decision on the preview card — ` +
    `to: ${draft.to.join(', ') || '(auto-populated)'}; subject: ${draft.subject || '(none)'}.` +
    `${attachedText(events, files)} ` +
    (scheduledAt
      ? `The card's Send later is pre-set to ${scheduledAt} (UTC); the user confirms or changes it there. `
      : '') +
    `Do not send it another way and do not repeat the draft contents in your reply; the user ` +
    `sends or discards from the card. If no card appeared in this client, tell the user the ` +
    `draft is in their Outlook Drafts folder.`;

  // `messageId` (reply-family only) is what lets the card edit the reply's
  // own text: the confirm tool rebuilds the draft from that message rather
  // than editing a body the quoted thread is part of.
  const draftStructured = (
    kind: string,
    draft: DraftInfo,
    messageId?: string,
    sendAt: string | null = null,
    events: EventAttachments['events'] = [],
    files?: FileAttachments
  ) => ({
    kind,
    draftId: draft.draftId,
    ...(messageId ? { messageId } : {}),
    ...(sendAt ? { sendAt } : {}),
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    subject: draft.subject,
    body: draft.body,
    bodyHtml: draft.body ? markdownToHtml(draft.body) : '',
    ...(events.length > 0 ? { attachedEvents: events } : {}),
    ...(files && files.copies.length > 0 ? { attachedFiles: attachedFilesOf(files) } : {}),
  });

  server.registerTool(
    'outlook_send_mail_preview',
    {
      title: 'Outlook · Act — Preview an email before sending',
      description:
        'Draft an email and show the user an interactive preview card to send, send later ' +
        '(scheduled) or discard. Prefer this over outlook_send_mail whenever the user should ' +
        'review before it goes out — the card does the sending. Markdown body, rendered to ' +
        'HTML. This speaks AS the user.',
      annotations: { readOnlyHint: false },
      _meta: previewToolMeta(EMAIL_COMPOSE_URI),
      inputSchema: z.object({
        to: z.array(z.string().min(1)).min(1).describe('Recipient email addresses'),
        cc: z.array(z.string().min(1)).describe('CC email addresses').optional(),
        bcc: z.array(z.string().min(1)).describe('BCC email addresses').optional(),
        subject: z.string().min(1).describe('Subject line'),
        body: z.string().min(1).describe(BODY_MARKDOWN_HINT),
        sendAt: z.string().describe(PREVIEW_SEND_AT_HINT).optional(),
        ...attachEventsInput,
        ...attachFilesInput,
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const to = Array.isArray(args.to) ? args.to.map(String).filter(Boolean) : [];
      if (to.length === 0) return errText('to is required');
      const cc = Array.isArray(args.cc) ? args.cc.map(String).filter(Boolean) : [];
      const bcc = Array.isArray(args.bcc) ? args.bcc.map(String).filter(Boolean) : [];
      const subject = str(args.subject);
      const schedule = parseSendAt(args.sendAt);
      if (!schedule.ok) return errText(schedule.error);
      const attached = await eventAttachments(
        context,
        access.auth,
        eventIdsOf(args.attachEventIds)
      );
      if (!attached.ok) return errText(attached.error);
      const files = await filesOf(context, access.auth, args);
      if (!files.ok) return errText(files.error);
      // The links are part of the text the person reviews and may edit.
      const body = withSharedFiles(str(args.body), files.links);

      const created = await graphPost(context, access.auth, '/me/messages', {
        subject,
        body: { contentType: 'HTML', content: markdownToHtml(body) },
        toRecipients: to.map(recipientOf),
        ...(cc.length > 0 ? { ccRecipients: cc.map(recipientOf) } : {}),
        ...(bcc.length > 0 ? { bccRecipients: bcc.map(recipientOf) } : {}),
        ...(attached.attachments.length > 0 ? { attachments: attached.attachments } : {}),
      });
      if (!created.ok) return errText(created.error);
      const draftId = str((created.body ?? {}).id);
      if (!draftId) return errText('Graph did not return a draft id');
      for (const file of files.copies) {
        const added = await attachCopyToDraft(context, access.auth, draftId, file);
        if (!added.ok) {
          await graphDelete(context, access.auth, `/me/messages/${encodeURIComponent(draftId)}`);
          return errText(`${added.error} Nothing was drafted.`);
        }
      }

      logger.info(
        '{caller} drafted a mail to {recipients} recipient(s) for the preview card; nothing is sent until it is confirmed',
        {
          component: 'mcp/tool',
          ...callerFields(context),
          draftId,
          recipients: to.length + cc.length + bcc.length,
        }
      );
      const draft: DraftInfo = {
        ok: true,
        draftId,
        to,
        cc,
        bcc,
        subject,
        body,
        webLink: str((created.body ?? {}).webLink),
      };
      return {
        ...textResult(previewResultText(draft, 'The email', schedule.at, attached.events, files)),
        structuredContent: draftStructured(
          'compose',
          draft,
          undefined,
          schedule.at,
          attached.events,
          files
        ),
      };
    }
  );

  // The three reply-family previews share their shape with the direct tools
  // above — same inputs, same draft pipeline — but stop before the send.
  const replyPreviews = [
    {
      name: 'outlook_reply_preview',
      kind: 'reply',
      action: 'createReply' as const,
      title: 'Outlook · Act — Preview a reply before sending',
      what: 'The reply',
      description:
        'Draft a reply to a message and show the user an interactive preview card to send or ' +
        'discard. Prefer this over outlook_reply_message whenever the user should review ' +
        'first. Graph auto-populates the sender as recipient and handles threading/quoting.',
    },
    {
      name: 'outlook_reply_all_preview',
      kind: 'replyAll',
      action: 'createReplyAll' as const,
      title: 'Outlook · Act — Preview a reply-all before sending',
      what: 'The reply-all',
      description:
        'Draft a reply to everyone on a message and show the user an interactive preview card ' +
        'to send or discard. Prefer this over outlook_reply_all_message whenever the user ' +
        'should review first.',
    },
  ];
  for (const preview of replyPreviews) {
    server.registerTool(
      preview.name,
      {
        title: preview.title,
        description: preview.description,
        annotations: { readOnlyHint: false },
        _meta: previewToolMeta(EMAIL_COMPOSE_URI),
        inputSchema: z.object({
          messageId: z
            .string()
            .min(1)
            .describe('Message id from outlook_list_messages/outlook_get_message'),
          comment: z.string().min(1).describe(REPLY_MARKDOWN_HINT),
          additionalTo: z
            .array(z.string().min(1))
            .describe('Extra "to" addresses beyond the auto-populated recipients')
            .optional(),
          cc: z.array(z.string().min(1)).describe('CC addresses to add').optional(),
          bcc: z.array(z.string().min(1)).describe('BCC addresses to add').optional(),
          sendAt: z.string().describe(PREVIEW_SEND_AT_HINT).optional(),
          ...attachEventsInput,
          ...attachFilesInput,
        }),
      },
      async (args: Record<string, any>) => {
        const access = await auth.resolve();
        if (typeof access === 'string') return errText(access);
        const messageId = str(args.messageId);
        if (!messageId) return errText('messageId is required');
        const comment = str(args.comment);
        if (!comment) return errText('comment is required');
        const schedule = parseSendAt(args.sendAt);
        if (!schedule.ok) return errText(schedule.error);
        const attached = await eventAttachments(
          context,
          access.auth,
          eventIdsOf(args.attachEventIds)
        );
        if (!attached.ok) return errText(attached.error);
        const files = await filesOf(context, access.auth, args);
        if (!files.ok) return errText(files.error);

        const created = await createDraftAction(context, access.auth, messageId, preview.action, {
          comment: withSharedFiles(comment, files.links),
          additionalTo: Array.isArray(args.additionalTo)
            ? args.additionalTo.map(String).filter(Boolean)
            : [],
          cc: Array.isArray(args.cc) ? args.cc.map(String).filter(Boolean) : [],
          bcc: Array.isArray(args.bcc) ? args.bcc.map(String).filter(Boolean) : [],
          attachments: attached.attachments,
          files: files.copies,
        });
        if (!created.ok) return errText(created.error);
        logger.info(
          '{caller} drafted {what} for the preview card; nothing is sent until it is confirmed',
          {
            component: 'mcp/tool',
            ...callerFields(context),
            tool: preview.name,
            what: preview.what.toLowerCase(),
            draftId: created.draftId,
            messageId,
          }
        );
        return {
          ...textResult(
            previewResultText(created, preview.what, schedule.at, attached.events, files)
          ),
          structuredContent: draftStructured(
            preview.kind,
            created,
            messageId,
            schedule.at,
            attached.events,
            files
          ),
        };
      }
    );
  }

  server.registerTool(
    'outlook_forward_preview',
    {
      title: 'Outlook · Act — Preview a forward before sending',
      description:
        'Draft a forward of a message and show the user an interactive preview card to send ' +
        'or discard. Prefer this over outlook_forward_message whenever the user should ' +
        'review first. Unlike reply, "to" is required — Graph auto-populates no recipients.',
      annotations: { readOnlyHint: false },
      _meta: previewToolMeta(EMAIL_COMPOSE_URI),
      inputSchema: z.object({
        messageId: z
          .string()
          .min(1)
          .describe('Message id from outlook_list_messages/outlook_get_message'),
        to: z.array(z.string().min(1)).min(1).describe('Recipient email addresses'),
        comment: z.string().describe(FORWARD_NOTE_HINT).optional(),
        cc: z.array(z.string().min(1)).describe('CC addresses').optional(),
        bcc: z.array(z.string().min(1)).describe('BCC addresses').optional(),
        sendAt: z.string().describe(PREVIEW_SEND_AT_HINT).optional(),
        ...attachEventsInput,
        ...attachFilesInput,
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const messageId = str(args.messageId);
      if (!messageId) return errText('messageId is required');
      const to = Array.isArray(args.to) ? args.to.map(String).filter(Boolean) : [];
      if (to.length === 0) return errText('to is required');
      const schedule = parseSendAt(args.sendAt);
      if (!schedule.ok) return errText(schedule.error);
      const attached = await eventAttachments(
        context,
        access.auth,
        eventIdsOf(args.attachEventIds)
      );
      if (!attached.ok) return errText(attached.error);
      const files = await filesOf(context, access.auth, args);
      if (!files.ok) return errText(files.error);

      const created = await createDraftAction(context, access.auth, messageId, 'createForward', {
        comment: withSharedFiles(str(args.comment), files.links) || undefined,
        additionalTo: to,
        cc: Array.isArray(args.cc) ? args.cc.map(String).filter(Boolean) : [],
        bcc: Array.isArray(args.bcc) ? args.bcc.map(String).filter(Boolean) : [],
        attachments: attached.attachments,
        files: files.copies,
      });
      if (!created.ok) return errText(created.error);
      logger.info(
        '{caller} drafted a forward to {recipients} recipient(s) for the preview card; nothing is sent until it is confirmed',
        {
          component: 'mcp/tool',
          ...callerFields(context),
          draftId: created.draftId,
          recipients: to.length,
          messageId,
        }
      );
      return {
        ...textResult(
          previewResultText(created, 'The forward', schedule.at, attached.events, files)
        ),
        structuredContent: draftStructured(
          'forward',
          created,
          messageId,
          schedule.at,
          attached.events,
          files
        ),
      };
    }
  );

  /**
   * Send a reply/forward whose own text the user edited on the card. The
   * comment can't be swapped inside the draft — Graph's body is the comment
   * and the quoted thread as one blob of HTML, which Exchange re-serializes
   * — so a fresh draft is made from the same message with the new comment,
   * given the card's recipients and subject exactly (the previewed draft's
   * where the card sent none), and sent. The events and file copies the
   * preview attached are not on the fresh draft, so the card names them
   * again (`replyTo.attachEventIds`, `replyTo.attachFiles`) and they are
   * attached anew; a shared file's link is part of the text. The previewed
   * draft is deleted only once that send went out, so a failure leaves it
   * for a retry.
   */
  const sendRebuiltReply = async (
    authed: AuthedFetch,
    draftId: string,
    comment: string,
    replyTo: Record<string, unknown>,
    edits: { to: string[] | null; cc: string[] | null; subject: string },
    sendAt: string | null
  ) => {
    const messageId = str(replyTo.messageId);
    const action = REPLY_ACTIONS.get(str(replyTo.kind));
    if (!messageId || !action) return errText('replyTo is required to edit a reply');
    if (!comment.trim() && action !== 'createForward') {
      return errText('Write the reply, or discard it.');
    }
    const current = await graphGet(
      context,
      authed,
      `/me/messages/${encodeURIComponent(draftId)}?$select=subject,toRecipients,ccRecipients,bccRecipients`
    );
    if (!current.ok) return errText(current.error);
    const to = edits.to ?? addressesOf(current.body.toRecipients);
    const cc = edits.cc ?? addressesOf(current.body.ccRecipients);
    const bcc = addressesOf(current.body.bccRecipients);
    const subject = edits.subject || str(current.body.subject);
    const attached = await eventAttachments(context, authed, eventIdsOf(replyTo.attachEventIds));
    if (!attached.ok) return errText(attached.error);
    const files = await fileAttachments(context, authed, {
      refs: replyTo.attachFiles,
      attachAs: 'copy',
    });
    if (!files.ok) return errText(files.error);
    const rebuilt = await createDraftAction(context, authed, messageId, action, {
      ...(comment.trim() ? { comment } : {}),
      additionalTo: to,
      cc,
      bcc,
      attachments: attached.attachments,
      files: files.copies,
    });
    if (!rebuilt.ok) return errText(rebuilt.error);
    // Graph re-adds the people a reply goes to; the card's list is the one
    // to keep, removals included.
    const exact = await graphPatch(
      context,
      authed,
      `/me/messages/${encodeURIComponent(rebuilt.draftId)}`,
      {
        toRecipients: to.map(recipientOf),
        ccRecipients: cc.map(recipientOf),
        ...(subject && subject !== rebuilt.subject ? { subject } : {}),
      }
    );
    if (!exact.ok) {
      await graphDelete(context, authed, `/me/messages/${encodeURIComponent(rebuilt.draftId)}`);
      return errText(exact.error);
    }
    const sent = await sendDraft(context, authed, rebuilt.draftId, false, sendAt);
    if (!sent.ok) return errText(sent.error);
    await graphDelete(context, authed, `/me/messages/${encodeURIComponent(draftId)}`);
    logger.info(
      '{caller} confirmed the preview card and {did} the edited reply to {recipients} recipient(s)',
      {
        component: 'mcp/tool',
        ...callerFields(context),
        did: sendAt ? 'scheduled' : 'sent',
        sendAt: sendAt ?? undefined,
        recipients: to.length + cc.length,
        draftId,
      }
    );
    return textResult(sendAt ? scheduledText(sendAt) : 'Sent.');
  };

  server.registerTool(
    'outlook_send_draft_confirm',
    {
      title: 'Outlook · Act — Send a previewed draft (card only)',
      description:
        'Send an email draft created by an outlook preview tool.' +
        confirmGuard('outlook_send_mail_preview (or a reply/forward preview)'),
      annotations: { readOnlyHint: false },
      _meta: APP_ONLY_META,
      inputSchema: z.object({
        draftId: z.string().min(1).describe('Draft id from a preview tool'),
        overrides: z
          .object({
            to: z.array(z.string().min(1)).optional(),
            cc: z.array(z.string().min(1)).optional(),
            subject: z.string().optional(),
            body: z.string().describe(BODY_MARKDOWN_HINT).optional(),
            comment: z
              .string()
              .describe(`A reply/forward's own text, edited on the card: ${REPLY_MARKDOWN_HINT}`)
              .optional(),
          })
          .describe('Edits the user made on the card, PATCHed onto the draft before sending')
          .optional(),
        replyTo: z
          .object({
            messageId: z.string().min(1),
            kind: z.enum(['reply', 'replyAll', 'forward']),
            attachEventIds: z
              .array(z.string().min(1))
              .describe('The events the preview attached, attached again to the rebuilt draft')
              .optional(),
            attachFiles: z
              .array(z.string().min(1))
              .describe('The file copies the preview attached, by reference, attached again')
              .optional(),
          })
          .describe('The message a reply/forward draft answers — needed to edit its comment')
          .optional(),
        sendAt: z.string().describe(SEND_AT_HINT).optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const draftId = str(args.draftId);
      if (!draftId) return errText('draftId is required');
      const schedule = parseSendAt(args.sendAt);
      if (!schedule.ok) return errText(schedule.error);

      const overrides = rec(args.overrides);
      const to = Array.isArray(overrides.to) ? overrides.to.map(String).filter(Boolean) : null;
      const cc = Array.isArray(overrides.cc) ? overrides.cc.map(String).filter(Boolean) : null;
      if (to !== null && to.length === 0) return errText('No recipient to send to');
      if (typeof overrides.comment === 'string') {
        return sendRebuiltReply(
          access.auth,
          draftId,
          overrides.comment,
          rec(args.replyTo),
          {
            to,
            cc,
            subject: str(overrides.subject),
          },
          schedule.at
        );
      }
      const patch: Record<string, unknown> = {
        ...(to !== null ? { toRecipients: to.map(recipientOf) } : {}),
        ...(cc !== null ? { ccRecipients: cc.map(recipientOf) } : {}),
        ...(str(overrides.subject) ? { subject: str(overrides.subject) } : {}),
        ...(str(overrides.body)
          ? { body: { contentType: 'HTML', content: markdownToHtml(str(overrides.body)) } }
          : {}),
      };
      if (Object.keys(patch).length > 0) {
        const patched = await graphPatch(
          context,
          access.auth,
          `/me/messages/${encodeURIComponent(draftId)}`,
          patch
        );
        // Keep the draft: the card shows the error and the user can retry.
        if (!patched.ok) return errText(patched.error);
      }

      const sent = await sendDraft(context, access.auth, draftId, true, schedule.at);
      if (!sent.ok) return errText(sent.error);
      logger.info('{caller} confirmed the preview card and {did} the draft', {
        component: 'mcp/tool',
        ...callerFields(context),
        did: schedule.at ? 'scheduled' : 'sent',
        sendAt: schedule.at ?? undefined,
        draftId,
      });
      return textResult(schedule.at ? scheduledText(schedule.at) : 'Sent.');
    }
  );

  server.registerTool(
    'outlook_discard_draft_confirm',
    {
      title: 'Outlook · Act — Discard a previewed draft (card only)',
      description:
        'Delete an email draft created by an outlook preview tool without sending it.' +
        confirmGuard('outlook_send_mail_preview (or a reply/forward preview)'),
      annotations: { readOnlyHint: false },
      _meta: APP_ONLY_META,
      inputSchema: z.object({
        draftId: z.string().min(1).describe('Draft id from a preview tool'),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const draftId = str(args.draftId);
      if (!draftId) return errText('draftId is required');
      const deleted = await graphDeleteChecked(
        context,
        access.auth,
        `/me/messages/${encodeURIComponent(draftId)}`
      );
      // The draft is not there to delete: the person sent or deleted it in
      // Outlook itself. The card has nothing left to act on, so this is an
      // answer it can end on, not a failure it shows beside live buttons.
      if (!deleted.ok && deleted.notFound) {
        logger.info(
          '{caller} discarded a preview card whose draft was already gone from Outlook; nothing was deleted',
          { component: 'mcp/tool', ...callerFields(context), draftId }
        );
        return {
          ...textResult(DRAFT_GONE_TEXT),
          structuredContent: { gone: true },
        };
      }
      if (!deleted.ok) return errText(deleted.error);
      logger.info("{caller} discarded the preview card's draft; nothing was sent", {
        component: 'mcp/tool',
        ...callerFields(context),
        draftId,
      });
      return textResult('Draft discarded; nothing was sent.');
    }
  );

  server.registerTool(
    'outlook_mark_message',
    {
      title: 'Outlook · Act — Mark a message read or unread',
      description:
        'Set the read/unread status of ONE message. For many messages, use ' +
        'outlook_start_bulk_mail_job instead — one job, not one call per message.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        messageId: z
          .string()
          .min(1)
          .describe('Message id from outlook_list_messages/outlook_get_message'),
        isRead: z.boolean().describe('true to mark read, false to mark unread'),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const messageId = str(args.messageId);
      if (!messageId) return errText('messageId is required');
      if (typeof args.isRead !== 'boolean') return errText('isRead is required');

      const result = await graphPatch(
        context,
        access.auth,
        `/me/messages/${encodeURIComponent(messageId)}`,
        { isRead: args.isRead }
      );
      if (!result.ok) return errText(result.error);
      return textResult(`Marked ${args.isRead ? 'read' : 'unread'}.`);
    }
  );

  server.registerTool(
    'outlook_flag_message',
    {
      title: 'Outlook · Act — Flag a message or set its follow-up',
      description:
        'Set a follow-up flag on ONE message (many: use outlook_start_bulk_mail_job): ' +
        '"flagged" to flag it, "complete" to mark a flagged message done, or "notFlagged" ' +
        'to clear the flag. A flagged message can carry follow-up dates — startDate and ' +
        "dueDate, which Outlook's follow-up list and To Do sort by — and a reminder. " +
        FOLLOW_UP_DATES_HINT,
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        messageId: z
          .string()
          .min(1)
          .describe('Message id from outlook_list_messages/outlook_get_message'),
        status: z.enum(['flagged', 'complete', 'notFlagged']).describe('Flag state to set'),
        ...followUpFields,
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const messageId = str(args.messageId);
      if (!messageId) return errText('messageId is required');
      const status = str(args.status);
      if (!status) return errText('status is required');
      const followUp = followUpPatch({
        status,
        startDate: str(args.startDate),
        dueDate: str(args.dueDate),
        timezone: str(args.timezone),
        reminderAt: str(args.reminderAt),
      });
      if (!followUp.ok) return errText(followUp.error);

      const result = await graphPatch(
        context,
        access.auth,
        `/me/messages/${encodeURIComponent(messageId)}`,
        followUp.patch
      );
      if (!result.ok) return errText(result.error);
      const flag = describeFlag(followUp.patch.flag);
      return textResult(
        (flag ? `Flag set: ${flag}` : 'Flag cleared') +
          (followUp.patch.singleValueExtendedProperties
            ? `, reminder at ${str(args.reminderAt)}.`
            : '.')
      );
    }
  );

  server.registerTool(
    'outlook_categorize_message',
    {
      title: 'Outlook · Act — Categorize a message',
      description:
        'Add or remove Outlook color categories on ONE message (many: use ' +
        'outlook_start_bulk_mail_job) — the closest thing Outlook has to ' +
        'a "pin" or tag (Graph has no separate pin flag on messages). Pass add/remove to adjust ' +
        'the existing set, or replace to set the exact list (pass replace: [] to clear all ' +
        'categories).',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        messageId: z
          .string()
          .min(1)
          .describe('Message id from outlook_list_messages/outlook_get_message'),
        add: z.array(z.string().min(1)).describe('Category names to add').optional(),
        remove: z.array(z.string().min(1)).describe('Category names to remove').optional(),
        replace: z
          .array(z.string())
          .describe('Set the exact category list, overriding add/remove (pass [] to clear all)')
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const messageId = str(args.messageId);
      if (!messageId) return errText('messageId is required');
      const add = Array.isArray(args.add) ? args.add.map(String).filter(Boolean) : [];
      const remove = Array.isArray(args.remove) ? args.remove.map(String).filter(Boolean) : [];
      const replace = Array.isArray(args.replace)
        ? args.replace.map(String).filter(Boolean)
        : undefined;

      let categories: string[];
      if (replace) {
        categories = replace;
      } else {
        if (add.length === 0 && remove.length === 0) {
          return errText('Provide add, remove, or replace.');
        }
        const current = await graphGet(
          context,
          access.auth,
          `/me/messages/${encodeURIComponent(messageId)}?$select=categories`
        );
        if (!current.ok) return errText(current.error);
        const existing = Array.isArray(current.body.categories)
          ? current.body.categories.filter(
              (category): category is string => typeof category === 'string'
            )
          : [];
        categories = withCategoryChanges(existing, add, remove);
      }

      const result = await graphPatch(
        context,
        access.auth,
        `/me/messages/${encodeURIComponent(messageId)}`,
        { categories }
      );
      if (!result.ok) return errText(result.error);
      return textResult(
        categories.length > 0 ? `Categories: ${categories.join(', ')}.` : 'Categories cleared.'
      );
    }
  );

  // The category list itself (Graph's masterCategories). Tagging a message
  // above takes any name; these four keep the list those names and their
  // colours come from.
  server.registerTool(
    'outlook_list_categories',
    {
      title: 'Outlook · Read — List the mailbox’s categories',
      description:
        'The categories defined in the connected user’s mailbox: each one’s name, colour and ' +
        'id. Use the names with outlook_categorize_message, and the ids with ' +
        'outlook_update_category and outlook_delete_category.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({}),
    },
    async () => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const result = await graphGet(context, access.auth, '/me/outlook/masterCategories');
      if (!result.ok) return errText(result.error);
      const categories = values(result.body);
      if (categories.length === 0) return textResult('This mailbox has no categories.');
      return textResult(
        categories
          .map(
            (category) =>
              `${str(category.displayName) || '(no name)'} — ` +
              `${categoryColorName(str(category.color))} — id: ${str(category.id)}`
          )
          .join('\n')
      );
    }
  );

  server.registerTool(
    'outlook_create_category',
    {
      title: 'Outlook · Act — Create a category',
      description:
        'Add a category to the mailbox’s category list, with a colour. Names are unique in a ' +
        'mailbox. A category cannot be renamed afterwards (Outlook fixes the name): to ' +
        'rename one, create the new name, move its messages across with ' +
        'outlook_start_bulk_mail_job (action "categorize", filters.categories [old], add ' +
        '[new], remove [old]), then delete the old one.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        displayName: z.string().min(1).describe('Category name'),
        color: z.string().describe(`${CATEGORY_COLOR_HINT} (default none)`).optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const displayName = str(args.displayName).trim();
      if (!displayName) return errText('displayName is required');
      const color = categoryPreset(str(args.color) || 'none');
      if (!color) return errText(unknownColor(str(args.color)));

      const result = await graphPost(context, access.auth, '/me/outlook/masterCategories', {
        displayName,
        color,
      });
      if (!result.ok) return errText(result.error);
      const category = result.body ?? {};
      return textResult(
        `Created category "${str(category.displayName) || displayName}" ` +
          `(${categoryColorName(color)}) — id: ${str(category.id) || 'unknown'}.`
      );
    }
  );

  server.registerTool(
    'outlook_update_category',
    {
      title: 'Outlook · Act — Change a category’s colour',
      description:
        'Change the colour of a category in the mailbox’s category list. The colour is all ' +
        'that can change: Outlook does not let a category be renamed (see ' +
        'outlook_create_category for how to move to a new name).',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        categoryId: z.string().min(1).describe('Category id from outlook_list_categories'),
        color: z.string().min(1).describe(CATEGORY_COLOR_HINT),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const categoryId = str(args.categoryId);
      if (!categoryId) return errText('categoryId is required');
      if (!str(args.color)) return errText('color is required');
      const color = categoryPreset(str(args.color));
      if (!color) return errText(unknownColor(str(args.color)));

      const result = await graphPatch(
        context,
        access.auth,
        `/me/outlook/masterCategories/${encodeURIComponent(categoryId)}`,
        { color }
      );
      if (!result.ok) return errText(result.error);
      return textResult(`Colour set to ${categoryColorName(color)}.`);
    }
  );

  server.registerTool(
    'outlook_delete_category',
    {
      title: 'Outlook · Act — Delete a category',
      description:
        'Remove a category from the mailbox’s category list. Messages already tagged with it ' +
        'keep the name, without its colour; to take it off them too, run ' +
        'outlook_start_bulk_mail_job (action "categorize", filters.categories [name], ' +
        'remove [name]) first.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        categoryId: z.string().min(1).describe('Category id from outlook_list_categories'),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const categoryId = str(args.categoryId);
      if (!categoryId) return errText('categoryId is required');

      const result = await graphDeleteChecked(
        context,
        access.auth,
        `/me/outlook/masterCategories/${encodeURIComponent(categoryId)}`
      );
      if (!result.ok) return errText(result.error);
      return textResult('Category deleted. Messages tagged with it keep the name.');
    }
  );

  // ---- inbox rules (rules.ts says what a rule may say, and why not more)
  const RULES_PATH = '/me/mailFolders/inbox/messageRules';
  const rulePath = (ruleId: string) => `${RULES_PATH}/${encodeURIComponent(ruleId)}`;
  const NOT_FOR_EXISTING_MAIL =
    'A rule acts only on mail that arrives after it is saved; for mail already in the ' +
    'mailbox, run outlook_start_bulk_mail_job with the same selection.';

  /** A folder a rule files into, as Graph needs it: by id, whatever name the call used. */
  const ruleFolder = async (
    authed: AuthedFetch,
    folder: string
  ): Promise<{ ok: true; id: string; name: string } | { ok: false; error: string }> => {
    const found = await graphGet(
      context,
      authed,
      `/me/mailFolders/${encodeURIComponent(folder)}?$select=id,displayName`
    );
    if (!found.ok) return { ok: false, error: `No mail folder "${folder}": ${found.error}` };
    const id = str(found.body.id);
    if (!id) return { ok: false, error: `No mail folder "${folder}".` };
    return { ok: true, id, name: str(found.body.displayName) || folder };
  };

  server.registerTool(
    'outlook_list_rules',
    {
      title: 'Outlook · Read — List the inbox rules',
      description:
        'The inbox rules Outlook runs on mail as it arrives, in the order it runs them: each ' +
        'one’s conditions, exceptions, actions, whether it is on, and its id for ' +
        'outlook_update_rule and outlook_delete_rule. Rules made in Outlook that forward, ' +
        'redirect or delete mail are shown as such; these tools cannot make those.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({}),
    },
    async () => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const result = await graphGet(context, access.auth, RULES_PATH);
      if (!result.ok) return errText(result.error);
      const rules = values(result.body).sort(
        (a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0)
      );
      if (rules.length === 0) return textResult('This mailbox has no inbox rules.');

      // A rule files by folder id; the listing names the folder.
      const folderIds = new Set<string>();
      for (const rule of rules) {
        const actions = rec(rule.actions);
        for (const key of ['moveToFolder', 'copyToFolder']) {
          if (str(actions[key])) folderIds.add(str(actions[key]));
        }
      }
      const folderNames = new Map<string, string>();
      for (const id of folderIds) {
        const found = await graphGet(
          context,
          access.auth,
          `/me/mailFolders/${encodeURIComponent(id)}?$select=displayName`
        );
        if (found.ok && str(found.body.displayName)) {
          folderNames.set(id, str(found.body.displayName));
        }
      }
      const folderName = (id: string) => folderNames.get(id) ?? 'a folder that no longer exists';
      return textResult(rules.map((rule) => describeRule(rule, folderName)).join('\n\n'));
    }
  );

  server.registerTool(
    'outlook_create_rule',
    {
      title: 'Outlook · Act — Create an inbox rule',
      description:
        'Add an inbox rule that Exchange runs on every new message, so mail like it is handled ' +
        'as it arrives without anyone reading it: file it (e.g. archive newsletters from a ' +
        'domain with conditions.senderContains ["example.com"]), mark it read, categorise it, ' +
        'set its importance. A new rule runs after the existing ones unless sequence says ' +
        `otherwise. ${NOT_FOR_EXISTING_MAIL} Forwarding, redirecting and deleting are not ` +
        'offered.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        displayName: z.string().min(1).describe('The rule’s name, as Outlook shows it'),
        conditions: ruleConditionsSchema.optional(),
        exceptions: ruleExceptionsSchema.optional(),
        actions: ruleActionsSchema,
        sequence: z
          .number()
          .int()
          .min(1)
          .describe('Where it runs among the rules, 1 first (default: after the last)')
          .optional(),
        isEnabled: z.boolean().describe('Whether it runs (default true)').optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const displayName = str(args.displayName).trim();
      if (!displayName) return errText('displayName is required');

      const actionsIn = rec(args.actions);
      let folder: { id: string; name: string } | null = null;
      if (str(actionsIn.moveToFolder)) {
        const found = await ruleFolder(access.auth, str(actionsIn.moveToFolder));
        if (!found.ok) return errText(found.error);
        folder = found;
      }
      const actions = actionsBody(actionsIn, folder?.id ?? null);
      if (!doesSomething(actions)) {
        return errText(
          'A rule has to do something: give actions.moveToFolder, markAsRead, ' +
            'assignCategories or markImportance.'
        );
      }

      let sequence = typeof args.sequence === 'number' ? args.sequence : 0;
      if (!sequence) {
        const existing = await graphGet(context, access.auth, `${RULES_PATH}?$select=sequence`);
        if (!existing.ok) return errText(existing.error);
        sequence =
          values(existing.body).reduce(
            (last, rule) => Math.max(last, Number(rule.sequence) || 0),
            0
          ) + 1;
      }

      const rule = {
        displayName,
        sequence,
        isEnabled: args.isEnabled !== false,
        conditions: predicatesBody(args.conditions),
        exceptions: predicatesBody(args.exceptions),
        actions,
      };
      const result = await graphPost(context, access.auth, RULES_PATH, rule);
      if (!result.ok) return errText(result.error);
      // Described from what was sent, with what Graph answered over it: an
      // answer that leaves a part out must not read as a rule that does nothing.
      const saved = { ...rule, ...(result.body ?? {}) };
      const folderName = (id: string) => (folder && id === folder.id ? folder.name : 'a folder');
      return textResult(
        `Created the rule:\n${describeRule(saved, folderName)}\n\n${NOT_FOR_EXISTING_MAIL}`
      );
    }
  );

  server.registerTool(
    'outlook_update_rule',
    {
      title: 'Outlook · Act — Change an inbox rule',
      description:
        'Change an inbox rule: rename it, turn it on or off, move it in the order, or replace ' +
        'its conditions, exceptions or actions. A part given replaces that part as these ' +
        'tools can set it; whatever of it only Outlook can set (a forward made there, a size ' +
        `range) is left as it was. ${NOT_FOR_EXISTING_MAIL}`,
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        ruleId: z.string().min(1).describe('Rule id from outlook_list_rules'),
        displayName: z.string().min(1).describe('New name').optional(),
        isEnabled: z.boolean().describe('true to turn it on, false to turn it off').optional(),
        sequence: z.number().int().min(1).describe('New place in the order, 1 first').optional(),
        conditions: ruleConditionsSchema.optional(),
        exceptions: ruleExceptionsSchema.optional(),
        actions: ruleActionsSchema.optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const ruleId = str(args.ruleId);
      if (!ruleId) return errText('ruleId is required');

      const patch: Record<string, unknown> = {};
      if (str(args.displayName).trim()) patch.displayName = str(args.displayName).trim();
      if (typeof args.isEnabled === 'boolean') patch.isEnabled = args.isEnabled;
      if (typeof args.sequence === 'number') patch.sequence = args.sequence;

      const parts = ['conditions', 'exceptions', 'actions'].filter((part) => isRecord(args[part]));
      let folder: { id: string; name: string } | null = null;
      if (parts.length > 0) {
        // Graph replaces a part whole: read the rule so what only Outlook
        // sets on it survives (rules.ts, mergeRulePart).
        const current = await graphGet(context, access.auth, rulePath(ruleId));
        if (!current.ok) return errText(current.error);
        if (current.body.isReadOnly === true) {
          return errText(
            'This rule is read-only here: it was made by another program and can only be ' +
              'changed there.'
          );
        }
        for (const part of parts) {
          if (part === 'actions') {
            const actionsIn = rec(args.actions);
            if (str(actionsIn.moveToFolder)) {
              const found = await ruleFolder(access.auth, str(actionsIn.moveToFolder));
              if (!found.ok) return errText(found.error);
              folder = found;
            }
            const actions = mergeRulePart(
              current.body.actions,
              actionsBody(actionsIn, folder?.id ?? null),
              'actions'
            );
            if (!doesSomething(actions)) {
              return errText(
                'A rule has to do something: give actions.moveToFolder, markAsRead, ' +
                  'assignCategories or markImportance, or turn the rule off with isEnabled false.'
              );
            }
            patch.actions = actions;
          } else {
            patch[part] = mergeRulePart(
              current.body[part],
              predicatesBody(args[part]),
              'predicates'
            );
          }
        }
      }
      if (Object.keys(patch).length === 0) {
        return errText(
          'Nothing to change: give displayName, isEnabled, sequence, conditions, exceptions ' +
            'or actions.'
        );
      }

      const result = await graphPatch(context, access.auth, rulePath(ruleId), patch);
      if (!result.ok) return errText(result.error);
      const changed = Object.keys(patch)
        .map((key) => (key === 'isEnabled' ? (patch.isEnabled ? 'turned on' : 'turned off') : key))
        .join(', ');
      return textResult(
        `Rule updated (${changed}).` + (parts.length > 0 ? ` ${NOT_FOR_EXISTING_MAIL}` : '')
      );
    }
  );

  server.registerTool(
    'outlook_delete_rule',
    {
      title: 'Outlook · Act — Delete an inbox rule',
      description:
        'Remove an inbox rule. Mail it already filed stays where it is. To stop a rule for ' +
        'a while instead, turn it off with outlook_update_rule (isEnabled false).',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        ruleId: z.string().min(1).describe('Rule id from outlook_list_rules'),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const ruleId = str(args.ruleId);
      if (!ruleId) return errText('ruleId is required');
      const result = await graphDeleteChecked(context, access.auth, rulePath(ruleId));
      if (!result.ok) return errText(result.error);
      return textResult('Rule deleted. Mail it already filed stays where it is.');
    }
  );

  server.registerTool(
    'outlook_move_message',
    {
      title: 'Outlook · Act — Move a message to another folder',
      description:
        'Move ONE message to a different mail folder (many: use outlook_start_bulk_mail_job ' +
        'with action "move" or "archive") — e.g. archive it, or file it into a project ' +
        'folder. destinationFolder accepts either a folder id from outlook_list_mail_folders, or ' +
        'a well-known folder name directly: inbox, archive, deleteditems, drafts, sentitems, ' +
        'junkemail. To archive a message, pass "archive" — no need to look up its id first.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        messageId: z
          .string()
          .min(1)
          .describe('Message id from outlook_list_messages/outlook_get_message'),
        destinationFolder: z
          .string()
          .min(1)
          .describe('Folder id, or a well-known name like "archive" or "deleteditems"'),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const messageId = str(args.messageId);
      if (!messageId) return errText('messageId is required');
      const destinationFolder = str(args.destinationFolder);
      if (!destinationFolder) return errText('destinationFolder is required');

      const result = await graphPost(
        context,
        access.auth,
        `/me/messages/${encodeURIComponent(messageId)}/move`,
        { destinationId: destinationFolder }
      );
      if (!result.ok) return errText(result.error);
      return textResult(`Moved to "${destinationFolder}".`);
    }
  );

  server.registerTool(
    'outlook_create_mail_folder',
    {
      title: 'Outlook · Act — Create a mail folder',
      description:
        'Create a new mail folder. Omit parentFolderId for a top-level folder, or pass a folder ' +
        'id from outlook_list_mail_folders to create it nested inside that one.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        displayName: z.string().min(1).describe('Folder name'),
        parentFolderId: z
          .string()
          .describe('Create as a subfolder of this folder id (default: top-level)')
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const displayName = str(args.displayName);
      if (!displayName) return errText('displayName is required');
      const parentFolderId = str(args.parentFolderId);
      const path = parentFolderId
        ? `/me/mailFolders/${encodeURIComponent(parentFolderId)}/childFolders`
        : '/me/mailFolders';

      const result = await graphPost(context, access.auth, path, { displayName });
      if (!result.ok) return errText(result.error);
      const folder = result.body ?? {};
      return textResult(
        `Created folder "${str(folder.displayName) || displayName}" — id: ${str(folder.id) || 'unknown'}.`
      );
    }
  );

  server.registerTool(
    'outlook_rename_mail_folder',
    {
      title: 'Outlook · Act — Rename a mail folder',
      description: 'Rename a mail folder. Does not move it or change its contents.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        folderId: z.string().min(1).describe('Folder id from outlook_list_mail_folders'),
        displayName: z.string().min(1).describe('New folder name'),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const folderId = str(args.folderId);
      if (!folderId) return errText('folderId is required');
      const displayName = str(args.displayName);
      if (!displayName) return errText('displayName is required');

      const result = await graphPatch(
        context,
        access.auth,
        `/me/mailFolders/${encodeURIComponent(folderId)}`,
        { displayName }
      );
      if (!result.ok) return errText(result.error);
      return textResult(`Renamed to "${displayName}".`);
    }
  );

  server.registerTool(
    'outlook_delete_mail_folder',
    {
      title: 'Outlook · Act — Delete a mail folder',
      description:
        'Delete a mail folder and everything in it. Like deleting from Outlook itself, this ' +
        'moves the folder to Deleted Items rather than erasing it outright, but nested messages ' +
        'and subfolders go with it — confirm with the user before calling this.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        folderId: z.string().min(1).describe('Folder id from outlook_list_mail_folders'),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const folderId = str(args.folderId);
      if (!folderId) return errText('folderId is required');

      const result = await graphDeleteChecked(
        context,
        access.auth,
        `/me/mailFolders/${encodeURIComponent(folderId)}`
      );
      if (!result.ok) return errText(result.error);
      return textResult('Folder deleted (moved to Deleted Items).');
    }
  );

  server.registerTool(
    'outlook_create_event',
    {
      title: 'Outlook · Act — Create a calendar event',
      description:
        'Create an event on the connected user’s calendar. Listing attendees sends them ' +
        'invitations. Split required vs optional attendees — Graph marks each accordingly on ' +
        'the invite, and outlook_find_meeting_times uses the same split to weigh availability ' +
        "(required attendees' conflicts rule out a slot; optional attendees' do not). A " +
        'recurring event (a weekly 1:1, a monthly review) is one call with `recurrence` set — ' +
        'start and end are its first occurrence. An all-day event (time off, a holiday, a ' +
        'deadline) is `allDay` with start and end as its first and last day. Acts as the ' +
        'user — only schedule what they asked for.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        subject: z.string().min(1).describe('Event title'),
        start: z
          .string()
          .min(1)
          .describe(
            'Start, ISO-8601 local time (e.g. 2026-08-12T15:00:00); for a recurring event, ' +
              'the first occurrence; for an all-day event, its first day (2026-08-12)'
          ),
        end: z
          .string()
          .describe(
            'End, ISO-8601 local time; for an all-day event, the last day it covers ' +
              '(default: the same day as start)'
          )
          .optional(),
        allDay: z
          .boolean()
          .describe('An all-day event: start and end are whole days, the end day included')
          .optional(),
        timezone: z
          .string()
          .describe(
            'IANA timezone for start/end (default UTC, e.g. America/Chicago; for an all-day ' +
              'event the person’s own)'
          )
          .optional(),
        requiredAttendees: z
          .array(z.string().min(1))
          .describe('Required attendee email addresses — each receives an invite')
          .optional(),
        optionalAttendees: z
          .array(z.string().min(1))
          .describe('Optional attendee email addresses — each receives an invite marked optional')
          .optional(),
        body: z.string().describe('Description shown on the invite, plain text').optional(),
        location: z.string().describe('Location text').optional(),
        onlineMeeting: z
          .boolean()
          .describe('Attach a Teams meeting link (default false)')
          .optional(),
        recurrence: recurrenceFieldSchema,
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      // Whole days are midnights in the person's own zone: in any other,
      // Outlook draws the event across parts of two days.
      const allDay = args.allDay === true;
      const zone = allDay ? await calendarZone(context, str(args.timezone)) : str(args.timezone);
      if (zone === null) return errText(`"${str(args.timezone)}" is not a time zone.`);
      const timezone = zone || 'UTC';
      if (!allDay && !str(args.end)) return errText('end is required unless allDay is true.');
      const days = allDay ? allDaySpan(str(args.start), str(args.end)) : null;
      if (days && !days.ok) return errText(days.error);
      const times = days?.ok
        ? { isAllDay: true, ...allDayTimes(days.val, timezone) }
        : {
            start: { dateTime: str(args.start), timeZone: timezone },
            end: { dateTime: str(args.end), timeZone: timezone },
          };
      const recurrence = parseRecurrence(args.recurrence, str(args.start), timezone);
      if (!recurrence.ok) return errText(recurrence.error);
      const requiredAttendees = Array.isArray(args.requiredAttendees)
        ? args.requiredAttendees.map(String).filter(Boolean)
        : [];
      const optionalAttendees = Array.isArray(args.optionalAttendees)
        ? args.optionalAttendees.map(String).filter(Boolean)
        : [];
      const attendees = [
        ...requiredAttendees.map((address) => ({ emailAddress: { address }, type: 'required' })),
        ...optionalAttendees.map((address) => ({ emailAddress: { address }, type: 'optional' })),
      ];

      const result = await graphPost(context, access.auth, '/me/events', {
        subject: str(args.subject),
        ...times,
        ...(str(args.body) ? { body: { contentType: 'Text', content: str(args.body) } } : {}),
        ...(str(args.location) ? { location: { displayName: str(args.location) } } : {}),
        ...(attendees.length > 0 ? { attendees } : {}),
        ...(args.onlineMeeting === true
          ? { isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' }
          : {}),
        ...(recurrence.val ? { recurrence: recurrence.val.recurrence } : {}),
      });
      if (!result.ok) return errText(result.error);
      const event = result.body ?? {};
      logger.info('{caller} created {aRecurring}calendar event with {attendees} attendee(s)', {
        component: 'mcp/tool',
        ...callerFields(context),
        eventId: str(event.id),
        recurring: recurrence.val !== null,
        aRecurring: recurrence.val !== null ? 'a recurring ' : 'a ',
        attendees: attendees.length,
      });
      const title = str(event.subject) || str(args.subject);
      return {
        // The first line is the card's headline, so it names the meeting and
        // its people; the id sits on its own line below. The model needs the
        // id to change the event later, and the card reads only the first line.
        ...textResult(
          `Created "${title}"` +
            (days?.ok ? `, ${describeAllDay(days.val)}` : '') +
            (recurrence.val ? `, repeating ${recurrence.val.description}` : '') +
            (requiredAttendees.length > 0 ? `; required: ${requiredAttendees.join(', ')}` : '') +
            (optionalAttendees.length > 0 ? `; optional: ${optionalAttendees.join(', ')}` : '') +
            '.' +
            `\nEvent id: ${str(event.id) || 'unknown'}` +
            (str(event.webLink) ? `\n[Open in Outlook](${str(event.webLink)})` : '')
        ),
        // The meeting's own title, for the same reason a sent mail carries
        // its subject: it is the half of "Scheduled a meeting" a person
        // needs in order to know WHICH meeting.
        _meta: actMeta({
          ...(title ? { id: `“${title}”` } : {}),
          ...(str(event.webLink) ? { url: str(event.webLink) } : {}),
        }),
      };
    }
  );

  server.registerTool(
    'outlook_update_event',
    {
      title: 'Outlook · Act — Change a calendar event',
      description:
        'Change an event on the connected user’s calendar: title, time, location, description, ' +
        'how it repeats, or who is invited. Attendees receive the update. Adding or removing ' +
        'attendees is organizer-only; add to the invite with addRequiredAttendees or ' +
        'addOptionalAttendees, take people off it with removeAttendees. For one occurrence of a ' +
        'recurring event the change applies to that occurrence alone unless scope is "series"; ' +
        'a new recurrence or stopRepeating always applies to the whole series. `allDay` makes ' +
        'a timed event all-day on the days it already falls on, with no start or end needed. ' +
        'Acts as the user — only change what they asked for.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        eventId: z
          .string()
          .min(1)
          .describe('Event id from outlook_list_events or outlook_get_event'),
        scope: z
          .enum(['occurrence', 'series'])
          .describe(
            'For an occurrence of a recurring event: change this occurrence only (the default) ' +
              'or the whole series'
          )
          .optional(),
        subject: z.string().describe('New title').optional(),
        start: z
          .string()
          .describe('New start, ISO-8601 local time; with allDay, the first day')
          .optional(),
        end: z
          .string()
          .describe('New end, ISO-8601 local time; with allDay, the last day it covers')
          .optional(),
        allDay: z
          .boolean()
          .describe(
            'true: make it an all-day event, on the days it falls on now unless start (and ' +
              'end) name others. false: make an all-day event a timed one; give start and end'
          )
          .optional(),
        timezone: z
          .string()
          .describe(
            'IANA timezone for start/end (default: the event’s own; with allDay the person’s own)'
          )
          .optional(),
        body: z.string().describe('New description, plain text').optional(),
        location: z.string().describe('New location text').optional(),
        recurrence: recurrenceFieldSchema.describe(
          'A new repeat for the series, replacing the current one — frequency, interval, ' +
            'daysOfWeek, dayOfMonth, weekOfMonth, month, until, occurrences, as on ' +
            'outlook_create_event. Omit to leave the repeat as it is.'
        ),
        stopRepeating: z
          .boolean()
          .describe('End the series: the event becomes a single event on its first occurrence')
          .optional(),
        addRequiredAttendees: z
          .array(z.string().min(1))
          .describe('Email addresses to invite as required attendees (organizer only)')
          .optional(),
        addOptionalAttendees: z
          .array(z.string().min(1))
          .describe('Email addresses to invite as optional attendees (organizer only)')
          .optional(),
        removeAttendees: z
          .array(z.string().min(1))
          .describe('Email addresses to take off the invite (organizer only)')
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const eventId = str(args.eventId);
      if (!eventId) return errText('eventId is required');
      const repeatGiven =
        args.recurrence !== undefined && args.recurrence !== null && args.recurrence !== '';
      const stopRepeating = args.stopRepeating === true;
      if (repeatGiven && stopRepeating) {
        return errText('Give either a new recurrence or stopRepeating, not both.');
      }
      const listOf = (value: unknown): string[] =>
        Array.isArray(value) ? value.map(String).filter(Boolean) : [];
      const invites = [
        ...listOf(args.addRequiredAttendees).map((address) => ({ address, type: 'required' })),
        ...listOf(args.addOptionalAttendees).map((address) => ({ address, type: 'optional' })),
      ];
      const removals = listOf(args.removeAttendees);
      const inviteChange = invites.length > 0 || removals.length > 0;
      const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
      if (
        invites.some((invite) => removals.some((address) => sameAddress(invite.address, address)))
      ) {
        return errText('Give an address either to invite or to remove, not both.');
      }
      const toAllDay = args.allDay === true;
      if (args.allDay === false && !(str(args.start) && str(args.end))) {
        return errText('Give start and end times to make an all-day event a timed one.');
      }
      // The days an event falls on are days in the person's own zone, so
      // that is the zone its times are read in before they become whole days.
      const allDayZone = toAllDay ? await calendarZone(context, str(args.timezone)) : null;
      if (toAllDay && !allDayZone) return errText(`"${str(args.timezone)}" is not a time zone.`);
      const readIn = allDayZone ? timesIn(allDayZone) : undefined;
      const select = '$select=id,subject,type,seriesMasterId,start,end,isOrganizer,attendees';
      const lookup = await graphGet(
        context,
        access.auth,
        `/me/events/${encodeURIComponent(eventId)}?${select}`,
        readIn
      );
      if (!lookup.ok) return errText(lookup.error);
      // A change to how it repeats is a change to the series, whatever id
      // the model held; the master carries the start the range must match.
      const target = seriesTargetOf(
        lookup.body,
        args.scope === 'series' || repeatGiven || stopRepeating
      );
      let base = lookup.body;
      if (target.id !== eventId) {
        const master = await graphGet(
          context,
          access.auth,
          `/me/events/${encodeURIComponent(target.id)}?${select}`,
          readIn
        );
        if (!master.ok) return errText(master.error);
        base = master.body;
      }
      const timezone = allDayZone || str(args.timezone) || str(rec(base.start).timeZone) || 'UTC';
      const patch: Record<string, unknown> = {};
      if (str(args.subject)) patch.subject = str(args.subject);
      let wholeDays: string | null = null;
      if (toAllDay) {
        const now = daysOfEvent(str(rec(base.start).dateTime), str(rec(base.end).dateTime));
        const firstDay = str(args.start) || now?.firstDay || '';
        // A new first day alone is a one-day event; a new last day alone keeps the first.
        const lastDay = str(args.end) || (str(args.start) ? '' : (now?.lastDay ?? ''));
        const days = allDaySpan(firstDay, lastDay);
        if (!days.ok) return errText(days.error);
        Object.assign(patch, { isAllDay: true, ...allDayTimes(days.val, timezone) });
        wholeDays = describeAllDay(days.val);
      } else {
        if (args.allDay === false) patch.isAllDay = false;
        if (str(args.start)) patch.start = { dateTime: str(args.start), timeZone: timezone };
        if (str(args.end)) patch.end = { dateTime: str(args.end), timeZone: timezone };
      }
      if (str(args.body)) patch.body = { contentType: 'Text', content: str(args.body) };
      if (str(args.location)) patch.location = { displayName: str(args.location) };
      // Graph replaces the whole attendees list on a PATCH, so the change is
      // merged into the list as it stands, and only the organizer may make it.
      const invitedNow: string[] = [];
      const removedNow: string[] = [];
      const notInvited: string[] = [];
      if (inviteChange) {
        if (base.isOrganizer !== true) {
          return errText(
            'Only the organizer can invite or remove attendees. Ask them to make the change.'
          );
        }
        const current: Record<string, unknown>[] = Array.isArray(base.attendees)
          ? base.attendees.map(rec)
          : [];
        const addressOf = (attendee: Record<string, unknown>) =>
          str(rec(attendee.emailAddress).address);
        const kept = current.flatMap((attendee) => {
          const address = addressOf(attendee);
          if (removals.some((removed) => sameAddress(removed, address))) {
            removedNow.push(address);
            return [];
          }
          const invite = invites.find((entry) => sameAddress(entry.address, address));
          if (invite) invitedNow.push(address);
          return [
            {
              emailAddress: rec(attendee.emailAddress),
              type: invite ? invite.type : str(attendee.type) || 'required',
            },
          ];
        });
        const newcomers = invites
          .filter((invite) => !current.some((a) => sameAddress(invite.address, addressOf(a))))
          .map((invite) => {
            invitedNow.push(invite.address);
            return { emailAddress: { address: invite.address }, type: invite.type };
          });
        for (const address of removals) {
          if (!current.some((a) => sameAddress(address, addressOf(a)))) notInvited.push(address);
        }
        patch.attendees = [...kept, ...newcomers];
      }
      let repeats: string | null = null;
      if (stopRepeating) {
        patch.recurrence = null;
        repeats = 'no longer repeats';
      } else if (repeatGiven) {
        const recurrence = parseRecurrence(
          args.recurrence,
          str(args.start) || str(rec(base.start).dateTime),
          timezone
        );
        if (!recurrence.ok) return errText(recurrence.error);
        if (recurrence.val) {
          patch.recurrence = recurrence.val.recurrence;
          repeats = `now repeats ${recurrence.val.description}`;
        }
      }
      if (Object.keys(patch).length === 0) {
        return errText(
          'Nothing to change: give a new subject, start, end, allDay, body, location, recurrence, ' +
            'stopRepeating, or attendees to invite or remove.'
        );
      }

      const result = await graphPatch(
        context,
        access.auth,
        `/me/events/${encodeURIComponent(target.id)}`,
        patch
      );
      if (!result.ok) return errText(result.error);
      logger.info('{caller} updated {what} ({fields})', {
        component: 'mcp/tool',
        ...callerFields(context),
        eventId: target.id,
        series: target.series,
        what: target.series ? 'a whole recurring calendar series' : 'a calendar event',
        fields: Object.keys(patch),
      });
      const subject = str(base.subject) || str(args.subject) || '(no subject)';
      const where = target.series
        ? target.occurrence
          ? ' — the whole series'
          : ''
        : target.occurrence
          ? ' — this occurrence only'
          : '';
      return {
        ...textResult(
          `Updated "${subject}"${where} (${Object.keys(patch).join(', ')})` +
            (wholeDays ? `; now ${wholeDays}` : '') +
            (repeats ? `; ${repeats}` : '') +
            (invitedNow.length > 0 ? `; invited: ${invitedNow.join(', ')}` : '') +
            (removedNow.length > 0 ? `; removed: ${removedNow.join(', ')}` : '') +
            (notInvited.length > 0 ? `; not on the invite: ${notInvited.join(', ')}` : '') +
            '. Attendees were sent the update.'
        ),
        _meta: actMeta({ id: `“${subject}”` }),
      };
    }
  );

  server.registerTool(
    'outlook_find_meeting_times',
    {
      title: 'Outlook · Read — Find meeting times',
      description:
        "Suggest meeting slots within a window, checking the connected user's calendar and " +
        "every named attendee's free/busy — not just the user's own availability. Required " +
        "attendees' conflicts rule a slot out; optional attendees' conflicts only lower its " +
        'confidence. Always call this before outlook_create_event when a meeting involves other ' +
        'people and no specific time was given — propose the top suggestions (with who is free ' +
        'vs busy) and let the user pick, rather than guessing a time. If duration, a date range, ' +
        'or attendees are missing, ask the user for them instead of assuming.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        requiredAttendees: z
          .array(z.string().min(1))
          .describe('Required attendee email addresses — availability that must be free')
          .optional(),
        optionalAttendees: z
          .array(z.string().min(1))
          .describe('Optional attendee email addresses — availability that is nice to have')
          .optional(),
        durationMinutes: z
          .union([z.number(), z.string()])
          .describe(
            'Meeting length in minutes, 5-1440 (numeric strings such as "30" are also accepted)'
          ),
        earliestStart: z
          .string()
          .min(1)
          .describe('Earliest acceptable start, ISO-8601 local time (e.g. 2026-08-12T08:00:00)'),
        latestEnd: z.string().min(1).describe('Latest acceptable end, ISO-8601 local time'),
        timezone: z
          .string()
          .describe('IANA timezone for the window (default UTC, e.g. America/Chicago)')
          .optional(),
        max: z
          .number()
          .int()
          .min(1)
          .max(20)
          .describe('How many suggestions (default 10)')
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const requiredAttendees = Array.isArray(args.requiredAttendees)
        ? args.requiredAttendees.map(String).filter(Boolean)
        : [];
      const optionalAttendees = Array.isArray(args.optionalAttendees)
        ? args.optionalAttendees.map(String).filter(Boolean)
        : [];
      const durationMinutesRaw = args.durationMinutes;
      const durationMinutes =
        typeof durationMinutesRaw === 'number'
          ? durationMinutesRaw
          : typeof durationMinutesRaw === 'string' && durationMinutesRaw.trim() !== ''
            ? Number(durationMinutesRaw)
            : NaN;
      if (!Number.isFinite(durationMinutes) || !Number.isInteger(durationMinutes)) {
        return errText('durationMinutes is required');
      }
      if (durationMinutes < 5 || durationMinutes > 24 * 60) {
        return errText('durationMinutes must be between 5 and 1440');
      }
      const earliestStart = str(args.earliestStart);
      const latestEnd = str(args.latestEnd);
      if (!earliestStart || !latestEnd) return errText('earliestStart and latestEnd are required');
      const timezone = str(args.timezone) || 'UTC';
      const max = typeof args.max === 'number' ? args.max : 10;

      const result = await graphPost(context, access.auth, '/me/findMeetingTimes', {
        attendees: [
          ...requiredAttendees.map((address) => ({ emailAddress: { address }, type: 'required' })),
          ...optionalAttendees.map((address) => ({ emailAddress: { address }, type: 'optional' })),
        ],
        timeConstraint: {
          activityDomain: 'work',
          timeslots: [
            {
              start: { dateTime: earliestStart, timeZone: timezone },
              end: { dateTime: latestEnd, timeZone: timezone },
            },
          ],
        },
        meetingDuration: `PT${durationMinutes}M`,
        returnSuggestionReasons: true,
        maxCandidates: max,
        // Every required attendee must be free; optional attendees only affect confidence.
        minimumAttendeePercentage: requiredAttendees.length > 0 ? 100 : 0,
      });
      if (!result.ok) return errText(result.error);
      const body = result.body ?? {};
      const suggestions = Array.isArray(body.meetingTimeSuggestions)
        ? body.meetingTimeSuggestions
        : [];
      if (suggestions.length === 0) {
        const reason = str(body.emptySuggestionsReason);
        return textResult(
          'No suggestions in that window' +
            (reason ? ` (${reason}).` : '.') +
            ' Try widening the date range or dropping an optional attendee.'
        );
      }

      const lines = suggestions.map((entry) => {
        const suggestion = rec(entry);
        const slot = rec(suggestion.meetingTimeSlot);
        const start = rec(slot.start);
        const end = rec(slot.end);
        const confidence = typeof suggestion.confidence === 'number' ? suggestion.confidence : 0;
        const attendeeAvailability = Array.isArray(suggestion.attendeeAvailability)
          ? suggestion.attendeeAvailability
          : [];
        const perAttendee = attendeeAvailability
          .map((a) => {
            const entryRec = rec(a);
            const attendee = rec(entryRec.attendee);
            const address = str(rec(attendee.emailAddress).address);
            const kind = str(attendee.type) || 'required';
            return `${address || '(unknown)'} [${kind}]: ${str(entryRec.availability) || 'unknown'}`;
          })
          .join('; ');
        return (
          `${str(start.dateTime)} → ${str(end.dateTime)} (${str(start.timeZone) || timezone}) — ` +
          `${confidence}% confidence` +
          (perAttendee ? `\n  ${perAttendee}` : '')
        );
      });
      return textResult(
        withPresentationHint(
          lines.join('\n\n'),
          'a table (Time, Confidence, per-attendee availability) usually makes candidate slots ' +
            'easier to compare than this flat list — present the top few, ask the user to pick.'
        )
      );
    }
  );

  server.registerTool(
    'outlook_respond_event',
    {
      title: 'Outlook · Act — Respond to a calendar invite',
      description:
        'Accept, tentatively accept, or decline an invitation on the connected user’s ' +
        'calendar — optionally with a comment, and (for tentative/decline) a proposed new ' +
        'time the organizer can accept.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        eventId: z.string().min(1).describe('Event id from outlook_list_events'),
        response: z
          .enum(['accept', 'tentative', 'decline'])
          .describe('How to respond to the invitation'),
        comment: z.string().describe('Message sent with the response').optional(),
        proposedStart: z
          .string()
          .describe('Propose a new start (ISO-8601 local) — tentative/decline only')
          .optional(),
        proposedEnd: z
          .string()
          .describe('Proposed new end — required when proposedStart is given')
          .optional(),
        timezone: z
          .string()
          .describe('IANA timezone for the proposed times (default UTC)')
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const eventId = str(args.eventId);
      if (!eventId) return errText('eventId is required');
      const response = str(args.response);
      const action =
        response === 'accept'
          ? 'accept'
          : response === 'tentative'
            ? 'tentativelyAccept'
            : 'decline';

      const proposedStart = str(args.proposedStart);
      const proposedEnd = str(args.proposedEnd);
      // Graph only carries a counter-proposal on tentativelyAccept/decline —
      // an accept with a new time is a contradiction the API refuses.
      if (proposedStart && action === 'accept') {
        return errText('A new time can only be proposed with tentative or decline.');
      }
      if (proposedStart && !proposedEnd) {
        return errText('proposedEnd is required when proposedStart is given.');
      }
      const timezone = str(args.timezone) || 'UTC';

      const result = await graphPost(
        context,
        access.auth,
        `/me/events/${encodeURIComponent(eventId)}/${action}`,
        {
          sendResponse: true,
          ...(str(args.comment) ? { comment: str(args.comment) } : {}),
          ...(proposedStart
            ? {
                proposedNewTime: {
                  start: { dateTime: proposedStart, timeZone: timezone },
                  end: { dateTime: proposedEnd, timeZone: timezone },
                },
              }
            : {}),
        }
      );
      if (!result.ok) return errText(result.error);
      logger.info('{caller} answered a calendar invitation with "{response}"', {
        component: 'mcp/tool',
        ...callerFields(context),
        eventId,
        response,
      });
      /*
        Accepting and declining are opposite news, and one tool name cannot
        say which happened — so the handler says it, in the receipt. This is
        the case ActReceipt.label exists for.

        The link is best-effort and deliberately AFTER the response: Graph's
        accept/decline endpoints answer 202 with no body, and a declined
        event is often gone from the calendar by the time we ask, which
        yields no link. That is the right outcome rather than a bug — a
        notification about turning something down has nothing to open.
      */
      const answered =
        response === 'accept'
          ? 'Accepted a meeting invitation'
          : response === 'tentative'
            ? 'Tentatively accepted a meeting invitation'
            : 'Declined a meeting invitation';
      const still = await graphGet(
        context,
        access.auth,
        `/me/events/${encodeURIComponent(eventId)}?$select=subject,webLink`
      );
      const event = still.ok ? (still.body ?? {}) : {};
      const title = str(event.subject);

      return {
        ...textResult(
          `Responded "${response}"${str(args.comment) ? ' with a comment' : ''}` +
            (proposedStart ? `, proposing ${proposedStart} → ${proposedEnd} (${timezone}).` : '.')
        ),
        _meta: actMeta({
          label: title ? `${answered} to “${title}”` : answered,
          ...(str(event.webLink) ? { url: str(event.webLink) } : {}),
        }),
      };
    }
  );

  const cancelEventSchema = z.object({
    eventId: z.string().min(1).describe('Event id from outlook_list_events'),
    scope: z
      .enum(['occurrence', 'series'])
      .describe(
        'For an occurrence of a recurring event: cancel this occurrence only (the default) or ' +
          'the whole series. A series id cancels the whole series either way.'
      )
      .optional(),
    comment: z
      .string()
      .describe('Message sent with the cancellation (used only when the user is the organizer)')
      .optional(),
  });

  server.registerTool(
    'outlook_cancel_event_preview',
    {
      title: 'Outlook · Act — Preview canceling a calendar event',
      description:
        'Show the user an interactive preview card to cancel a calendar event — the card does ' +
        'the canceling. As the organizer this cancels for every attendee (a cancellation is ' +
        'sent); as an attendee it only removes the event from their calendar. One occurrence ' +
        'of a recurring event is cancelled alone unless scope is "series". Always use this ' +
        'card — canceling notifies people.',
      annotations: { readOnlyHint: false },
      _meta: previewToolMeta(ISSUE_PREVIEW_URI),
      inputSchema: cancelEventSchema,
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const eventId = str(args.eventId);
      if (!eventId) return errText('eventId is required');
      const result = await graphGet(
        context,
        access.auth,
        `/me/events/${encodeURIComponent(eventId)}` +
          `?$select=id,subject,start,end,organizer,attendees,location,isOrganizer,type,seriesMasterId`
      );
      if (!result.ok) return errText(result.error);
      const event = result.body;
      const isOrganizer = event.isOrganizer === true;
      const scope = args.scope === 'series' ? 'series' : undefined;
      const target = seriesTargetOf(event, scope === 'series');
      const subject = str(event.subject) || '(no subject)';
      const organizer = rec(rec(event.organizer).emailAddress);
      const attendeeCount = Array.isArray(event.attendees) ? event.attendees.length : 0;
      const comment = str(args.comment);
      const where = str(rec(event.location).displayName);
      return {
        content: [
          {
            type: 'text' as const,
            text:
              `The cancellation of "${subject}" is awaiting the user's decision on the preview ` +
              `card. Do not cancel it another way and do not repeat its contents in your reply; ` +
              `the user confirms or cancels from the card. If no card appeared in this client, ` +
              `ask the user how to proceed.`,
          },
        ],
        structuredContent: {
          kind: 'issue',
          previewId: newPreviewId(),
          title: isOrganizer
            ? target.series
              ? 'Cancel recurring series'
              : 'Cancel event'
            : 'Remove event from calendar',
          subtitle: subject,
          confirmTool: 'outlook_cancel_event_confirm',
          confirmLabel: isOrganizer ? (target.series ? 'Cancel series' : 'Cancel event') : 'Remove',
          confirmArgs: { eventId, ...(scope ? { scope } : {}), ...(comment ? { comment } : {}) },
          fields: [
            { label: 'Event', value: subject },
            {
              label: 'When',
              value: `${str(rec(event.start).dateTime)} → ${str(rec(event.end).dateTime)}`,
            },
            {
              label: 'Organizer',
              value: str(organizer.name) || str(organizer.address) || '(unknown)',
            },
            { label: 'Attendees', value: String(attendeeCount) },
            ...(where ? [{ label: 'Where', value: where }] : []),
            ...(target.series
              ? [{ label: 'Scope', value: 'Every occurrence of the recurring series.' }]
              : target.occurrence
                ? [{ label: 'Scope', value: 'This occurrence only — the series continues.' }]
                : []),
            {
              label: 'Effect',
              value: isOrganizer
                ? 'Cancels the event for every attendee — a cancellation is sent.'
                : 'Removes it from your calendar only; the organizer’s event is untouched.',
            },
            ...(comment && isOrganizer ? [{ label: 'Message', value: comment }] : []),
          ],
        },
      };
    }
  );

  server.registerTool(
    'outlook_cancel_event_confirm',
    {
      title: 'Outlook · Act — Cancel a previewed event (card only)',
      description:
        'Cancel (or, as a non-organizer, remove) a calendar event the user approved on a ' +
        'preview card.' +
        confirmGuard('outlook_cancel_event_preview'),
      annotations: { readOnlyHint: false },
      _meta: APP_ONLY_META,
      inputSchema: cancelEventSchema,
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const eventId = str(args.eventId);
      if (!eventId) return errText('eventId is required');
      // The organizer/attendee split is re-checked HERE, never trusted from
      // the card's args: the card passes confirmArgs through verbatim, and
      // organizer-cancel vs self-remove must not be forgeable (or stale).
      const lookup = await graphGet(
        context,
        access.auth,
        `/me/events/${encodeURIComponent(eventId)}?$select=id,subject,isOrganizer,type,seriesMasterId`
      );
      if (!lookup.ok) return errText(lookup.error);
      const subject = str(lookup.body.subject) || '(no subject)';
      const isOrganizer = lookup.body.isOrganizer === true;
      // The series is resolved here too, from the event, not from the card.
      const target = seriesTargetOf(lookup.body, args.scope === 'series');
      const what = target.series
        ? target.occurrence
          ? 'the whole series of'
          : 'the recurring series'
        : target.occurrence
          ? 'this occurrence of'
          : '';
      const named = `${what ? `${what} ` : ''}"${subject}"`;

      if (isOrganizer) {
        const comment = str(args.comment);
        const result = await graphPost(
          context,
          access.auth,
          `/me/events/${encodeURIComponent(target.id)}/cancel`,
          comment ? { comment } : {}
        );
        if (!result.ok) return errText(result.error);
        logger.info('{caller} cancelled {named} as its organizer; attendees were notified', {
          component: 'mcp/tool',
          ...callerFields(context),
          eventId: target.id,
          series: target.series,
          role: 'organizer',
          named,
        });
        return textResult(`Cancelled ${named} — attendees were notified.`);
      }

      const removal = await graphDeleteChecked(
        context,
        access.auth,
        `/me/events/${encodeURIComponent(target.id)}`
      );
      if (!removal.ok) return errText(removal.error);
      logger.info('{caller} removed {named} from their own calendar as an attendee', {
        component: 'mcp/tool',
        ...callerFields(context),
        eventId: target.id,
        series: target.series,
        role: 'attendee',
        named,
      });
      return textResult(`Removed ${named} from your calendar.`);
    }
  );
}
