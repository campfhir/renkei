/**
 * invariant: the credential has one of two shapes, and every method works
 * identically against either. A string is the org's bot token
 * (connector_configs 'webex-bot'); an `AuthedFetch` is a person's grant,
 * from @renkei/delegate-client.
 *
 * security: the bot token is an org-wide secret that legitimately lives
 * in this process. A person's token never does: the delegate worker holds
 * it and attaches it, so a caller with no MCP session of its own (the
 * interactive worker) can act as a specific person without ever seeing
 * their token.
 *
 * invariant: live queries only. This connector persists nothing itself
 * (see the data contract in index.ts).
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { AuthedFetch } from '@renkei/delegate-client';
import { LaneLimiter, type RequestLane } from '@renkei/rate-limit';
import { isRecord } from '@renkei/guards';

const API_BASE = 'https://webexapis.com/v1';
/** vendor: the largest page WebEx serves for /rooms. */
const ROOMS_PAGE_SIZE = 100;
/**
 * why: without a bound, an unreachable host (DNS not yet up right after a
 * boot, a stalled connection) hangs `fetch` forever, and a hung request in
 * the worker's webhook-health sweep or in ambient message processing has
 * nothing to say why it never came back.
 */
const REQUEST_TIMEOUT_MS = 15_000;
/**
 * why: a 20MB upload on a slow uplink legitimately takes minutes of
 * transfer, so a multipart POST gets a longer deadline than an ordinary
 * JSON call.
 *
 * invariant: matches UPLOAD_TIMEOUT_MS in apps/web's fetch-guard.ts. This
 * package cannot import that, so the number is duplicated rather than
 * adding a cross-package dependency for one constant.
 */
const UPLOAD_TIMEOUT_MS = 120_000;
/**
 * vendor: WebEx rejects a message's markdown/text outright past this many
 * UTF-8 bytes ("The maximum message length is 7439 bytes.", per WebEx's
 * Messaging API spec).
 *
 * why: exported so a caller composing a message that might run long can
 * check against it and attach the overflow as a file instead of failing
 * the send.
 */
export const MESSAGE_TEXT_LIMIT_BYTES = 7439;

const NOTE_TO_SELF_TITLE = 'Note to Self';
/** invariant: at most this many group rooms are probed for membership before giving up and creating one. */
const SOLO_PROBE_CAP = 8;

/**
 * invariant: every WebexClient in this process shares these two buckets.
 *
 * why: background covers webhook floods and sweeps over many tenants,
 * which would otherwise fire a burst at WebEx all at once. Interactive
 * covers the live ACL check behind a knowledge search and is sized for one
 * whole query without queuing: a search makes up to one membership call
 * per distinct room across its overfetched candidates, as many as 20, and
 * the gate drops whatever is still unverified after 3 seconds. Sharing one
 * bucket meant a webhook flood could push a user's search past that
 * deadline, and withheld results read as "you do not have access".
 */
const limiter = new LaneLimiter({
  interactive: { capacity: 20, refillPerSecond: 10 },
  background: { capacity: 5, refillPerSecond: 5 },
});

export interface WebexMessage {
  id: string;
  roomId: string;
  roomType: string | null;
  text: string | null;
  personId: string | null;
  personEmail: string | null;
  /** invariant: the thread root when the message is a threaded reply, else null. */
  parentId: string | null;
  created: string | null;
}

export interface WebexPerson {
  id: string;
  emails: string[];
  displayName: string | null;
}

export interface WebexRoom {
  id: string;
  title: string | null;
  type: string | null;
  lastActivity: string | null;
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/**
 * vendor: WebEx pages list endpoints RFC 5988-style, with a
 * `Link: <url>; rel="next"` header and never a cursor in the body. The url
 * is absolute.
 *
 * security: a link off the API host is never followed; it answers null,
 * as the last page does.
 */
export function webexNextPagePath(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="?next"?/.exec(part.trim());
    if (!match) continue;
    const url = match[1];
    if (url.startsWith(API_BASE)) return url.slice(API_BASE.length);
    // vendor: a relative link has never been seen from WebEx, but is harmless to honor.
    if (url.startsWith('/')) return url;
    return null;
  }
  return null;
}

export interface WebexAttachmentAction {
  id: string;
  personId: string | null;
  roomId: string | null;
  /** invariant: the message carrying the card whose button was pressed. */
  messageId: string | null;
  /** vendor: the submitted Action.Submit data plus any card Input values, in one object. */
  inputs: Record<string, unknown>;
}

/** vendor: WebEx allows at most one file per message. */
export interface OutgoingFile {
  filename: string;
  contentType?: string;
  bytes: Uint8Array;
}

export interface OutgoingMessage {
  /** invariant: one of roomId / toPersonEmail is required. */
  roomId?: string;

  toPersonEmail?: string;
  /** invariant: the thread root to reply under; omitted means a new top-level message. */
  parentId?: string;
  markdown?: string;
  text?: string;
  /** invariant: Adaptive Card attachments, already shaped by the caller (see cards.ts). */
  attachments?: unknown[];
  /**
   * vendor: WebEx's JSON `files` field only accepts a public URL, not
   * bytes, so a message with a file goes as multipart/form-data.
   *
   * example: the overflow when markdown/text runs past
   * MESSAGE_TEXT_LIMIT_BYTES, alongside a short markdown/text or alone.
   */
  file?: OutgoingFile;
}

export interface WebexWebhook {
  id: string;
  name: string | null;
  targetUrl: string | null;
  resource: string | null;
  event: string | null;
  /** vendor: WebEx echoes the signing secret back on reads, which is how drift is detected. */
  secret: string | null;
  /** vendor: 'active', or 'inactive' once WebEx gives up on a failing target. */
  status: string | null;
}

export interface WebhookRegistration {
  name: string;
  targetUrl: string;
  resource: string;
  event: string;
  secret: string;
}

function readMessage(body: Record<string, unknown>): WebexMessage | null {
  const id = optionalString(body.id);
  const roomId = optionalString(body.roomId);
  if (!id || !roomId) return null;

  return {
    id,
    roomId,
    roomType: optionalString(body.roomType),
    text: optionalString(body.text),
    personId: optionalString(body.personId),
    personEmail: optionalString(body.personEmail),
    parentId: optionalString(body.parentId),
    created: optionalString(body.created),
  };
}

function readRoom(body: Record<string, unknown>): WebexRoom | null {
  const id = optionalString(body.id);
  if (!id) return null;
  return {
    id,
    title: optionalString(body.title),
    type: optionalString(body.type),
    lastActivity: optionalString(body.lastActivity),
  };
}

function readWebhook(body: Record<string, unknown>): WebexWebhook | null {
  const id = optionalString(body.id);
  if (!id) return null;
  return {
    id,
    name: optionalString(body.name),
    targetUrl: optionalString(body.targetUrl),
    resource: optionalString(body.resource),
    event: optionalString(body.event),
    secret: optionalString(body.secret),
    status: optionalString(body.status),
  };
}

export class WebexClient {
  /**
   * why: set at construction, where the caller knows what it is doing: the
   * knowledge verifier builds an interactive client, the worker a
   * background one.
   */
  private readonly lane: RequestLane;

  constructor(
    private readonly credential: string | AuthedFetch,
    options?: { lane?: RequestLane }
  ) {
    this.lane = options?.lane ?? 'background';
  }

  /**
   * invariant: the one place a request leaves this client.
   *
   * vendor: a person's fetcher attaches the credential itself, and the
   * delegate would drop anything we set in Authorization, so none is set.
   */
  private send(
    url: string,
    init: Omit<RequestInit, 'headers'> & { headers: Record<string, string> }
  ): Promise<Response> {
    if (typeof this.credential === 'string') {
      return fetch(url, {
        ...init,
        headers: { Authorization: `Bearer ${this.credential}`, ...init.headers },
      });
    }
    return this.credential(url, init);
  }

  private async request(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown
  ): Promise<Result<Record<string, unknown>, 'WEBEX_API_ERROR'>> {
    const result = await this.requestPage(method, path, body);
    return result.ok ? ok(result.val.body) : result;
  }

  /**
   * vendor: WebEx's paging cursor lives in a header, not the body, so
   * `request` alone cannot see it.
   */
  private async requestPage(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown
  ): Promise<Result<{ body: Record<string, unknown>; next: string | null }, 'WEBEX_API_ERROR'>> {
    await limiter.take(this.lane);
    let response: Response;
    try {
      response = await this.send(`${API_BASE}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return err('WEBEX_API_ERROR' as const, {
        message: timedOut
          ? `WebEx API timed out after ${REQUEST_TIMEOUT_MS}ms for ${path}`
          : `WebEx API unreachable: ${error instanceof Error ? error.message : String(error)}`,
      });
    }

    if (!response.ok) {
      return err('WEBEX_API_ERROR' as const, {
        message: `WebEx API ${response.status} for ${path}${await webexErrorDetail(response)}`,
      });
    }

    // vendor: deletes answer 204 with no body.
    if (response.status === 204) return ok({ body: {}, next: null });

    const parsed: unknown = await response.json().catch(() => null);
    if (!isRecord(parsed)) {
      return err('WEBEX_API_ERROR' as const, { message: `WebEx API returned no JSON for ${path}` });
    }
    return ok({ body: parsed, next: webexNextPagePath(response.headers.get('link')) });
  }

  private get(path: string): Promise<Result<Record<string, unknown>, 'WEBEX_API_ERROR'>> {
    return this.request('GET', path);
  }

  /**
   * why: multipart/form-data is the one shape `request` cannot make, since
   * it always JSON-encodes. Only a message carrying a `file` needs it.
   *
   * vendor: string fields ride alongside the bytes in one form, as WebEx's
   * own Message Attachments guide describes
   * (`-F roomId=... -F files=@doc.pdf`).
   */
  private async postForm(
    path: string,
    fields: Record<string, string | undefined>,
    file: OutgoingFile
  ): Promise<Result<Record<string, unknown>, 'WEBEX_API_ERROR'>> {
    await limiter.take(this.lane);
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      if (value) form.append(key, value);
    }
    form.append(
      'files',
      new Blob([new Uint8Array(file.bytes)], {
        type: file.contentType || 'application/octet-stream',
      }),
      file.filename
    );
    let response: Response;
    try {
      response = await this.send(`${API_BASE}${path}`, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: form,
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return err('WEBEX_API_ERROR' as const, {
        message: timedOut
          ? `WebEx API timed out after ${UPLOAD_TIMEOUT_MS}ms for ${path}`
          : `WebEx API unreachable: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
    if (!response.ok) {
      return err('WEBEX_API_ERROR' as const, {
        message: `WebEx API ${response.status} for ${path}${await webexErrorDetail(response)}`,
      });
    }
    const parsed: unknown = await response.json().catch(() => null);
    if (!isRecord(parsed)) {
      return err('WEBEX_API_ERROR' as const, { message: `WebEx API returned no JSON for ${path}` });
    }
    return ok(parsed);
  }

  /** vendor: a webhook carries only a message's id, never its content. */
  async getMessage(messageId: string): Promise<Result<WebexMessage, 'WEBEX_API_ERROR'>> {
    const result = await this.get(`/messages/${encodeURIComponent(messageId)}`);
    if (!result.ok) return result;
    const message = readMessage(result.val);
    if (!message) {
      return err('WEBEX_API_ERROR' as const, { message: 'message response missing id/roomId' });
    }
    return ok(message);
  }

  /**
   * invariant: the rooms are the token owner's, most recently active
   * first. A bot token sees the bot's rooms and a user token the user's
   * own, which is what lets a user's own grant search spaces the bot was
   * never invited to.
   *
   * vendor: WebEx serves at most 100 per page and offers no offset, so
   * anything past that is gathered by following the `Link: rel="next"`
   * header.
   *
   * why: a failed page fails the call, because a silent partial list would
   * read as "these are all your rooms".
   */
  async listRooms(max = 30): Promise<Result<WebexRoom[], 'WEBEX_API_ERROR'>> {
    const rooms: WebexRoom[] = [];
    let path: string | null = `/rooms?max=${Math.min(max, ROOMS_PAGE_SIZE)}&sortBy=lastactivity`;
    while (path !== null && rooms.length < max) {
      const result = await this.requestPage('GET', path);
      if (!result.ok) return result;
      const items = result.val.body.items;
      if (!Array.isArray(items)) {
        return err('WEBEX_API_ERROR' as const, { message: 'rooms response missing items' });
      }
      for (const item of items) {
        if (rooms.length >= max) break;
        if (!isRecord(item)) continue;
        const room = readRoom(item);
        if (room) rooms.push(room);
      }
      // why: an empty page with a next link would loop forever on a WebEx quirk;
      // treat it as the end.
      path = items.length === 0 ? null : result.val.next;
    }
    return ok(rooms);
  }

  /** invariant: newest first, and only what the token's owner may read. */
  async listMessages(roomId: string, max = 20): Promise<Result<WebexMessage[], 'WEBEX_API_ERROR'>> {
    const result = await this.get(`/messages?roomId=${encodeURIComponent(roomId)}&max=${max}`);
    if (!result.ok) return result;
    const items = result.val.items;
    if (!Array.isArray(items)) {
      return err('WEBEX_API_ERROR' as const, { message: 'messages response missing items' });
    }
    const messages: WebexMessage[] = [];
    for (const item of items) {
      if (!isRecord(item)) continue;
      const message = readMessage(item);
      if (message) messages.push(message);
    }
    return ok(messages);
  }

  async getRoom(roomId: string): Promise<Result<WebexRoom, 'WEBEX_API_ERROR'>> {
    const result = await this.get(`/rooms/${encodeURIComponent(roomId)}`);
    if (!result.ok) return result;
    const room = readRoom(result.val);
    if (!room) return err('WEBEX_API_ERROR' as const, { message: 'room response missing id' });
    return ok(room);
  }

  /**
   * vendor: a point in time and a given message are the two cursors WebEx
   * offers into a room's history, which it serves newest first.
   *
   * why: the room-day rebuild walks a day backwards with these until it
   * crosses the day's start.
   */
  async listMessagesBefore(
    roomId: string,
    options: { before?: string; beforeMessage?: string; max?: number } = {}
  ): Promise<Result<WebexMessage[], 'WEBEX_API_ERROR'>> {
    const params = new URLSearchParams({ roomId, max: String(options.max ?? 100) });
    if (options.beforeMessage) params.set('beforeMessage', options.beforeMessage);
    else if (options.before) params.set('before', options.before);
    const result = await this.get(`/messages?${params.toString()}`);
    if (!result.ok) return result;
    const items = result.val.items;
    if (!Array.isArray(items)) {
      return err('WEBEX_API_ERROR' as const, { message: 'messages response missing items' });
    }
    const messages: WebexMessage[] = [];
    for (const item of items) {
      if (!isRecord(item)) continue;
      const message = readMessage(item);
      if (message) messages.push(message);
    }
    return ok(messages);
  }

  /**
   * security: this is the live ACL check for WebEx content. Room
   * membership is exactly WebEx's own access rule for messages, asked at
   * query time.
   */
  async isRoomMember(
    roomId: string,
    personEmail: string
  ): Promise<Result<boolean, 'WEBEX_API_ERROR'>> {
    const query = `roomId=${encodeURIComponent(roomId)}&personEmail=${encodeURIComponent(personEmail)}`;
    const result = await this.get(`/memberships?${query}`);
    if (!result.ok) return result;
    const items = result.val.items;
    return ok(Array.isArray(items) && items.length > 0);
  }

  /**
   * why: the room comes back too, because a `toPersonEmail` send lands in
   * a 1:1 room the caller never named, and only this response says which.
   */
  async postMessage(
    message: OutgoingMessage
  ): Promise<Result<{ id: string; roomId: string | null }, 'WEBEX_API_ERROR'>> {
    const result = message.file
      ? await this.postForm(
          '/messages',
          {
            roomId: message.roomId,
            toPersonEmail: message.toPersonEmail,
            parentId: message.parentId,
            markdown: message.markdown,
            text: message.text,
          },
          message.file
        )
      : await this.request('POST', '/messages', message);
    if (!result.ok) return result;
    const id = optionalString(result.val.id);
    if (!id) return err('WEBEX_API_ERROR' as const, { message: 'message response missing id' });
    return ok({ id, roomId: optionalString(result.val.roomId) });
  }

  /**
   * security: the webhook only carries the action id, and even if it
   * carried more, acting on unfetched webhook data would mean trusting the
   * network instead of WebEx.
   */
  async getAttachmentAction(
    actionId: string
  ): Promise<Result<WebexAttachmentAction, 'WEBEX_API_ERROR'>> {
    const result = await this.get(`/attachment/actions/${encodeURIComponent(actionId)}`);
    if (!result.ok) return result;
    const body = result.val;

    const id = optionalString(body.id);
    if (!id) {
      return err('WEBEX_API_ERROR' as const, { message: 'attachment action missing id' });
    }
    const inputs = body.inputs;

    return ok({
      id,
      personId: optionalString(body.personId),
      roomId: optionalString(body.roomId),
      messageId: optionalString(body.messageId),
      inputs:
        typeof inputs === 'object' && inputs !== null && !Array.isArray(inputs)
          ? { ...inputs }
          : {},
    });
  }

  /** why: this is how a button press resolves to an identity. */
  async getPerson(personId: string): Promise<Result<WebexPerson, 'WEBEX_API_ERROR'>> {
    const result = await this.get(`/people/${encodeURIComponent(personId)}`);
    if (!result.ok) return result;
    const body = result.val;

    const id = optionalString(body.id);
    if (!id) return err('WEBEX_API_ERROR' as const, { message: 'person response missing id' });

    const emails = Array.isArray(body.emails)
      ? body.emails.filter((value): value is string => typeof value === 'string')
      : [];

    return ok({ id, emails, displayName: optionalString(body.displayName) });
  }

  /**
   * vendor: webhooks are scoped to the creating credential, so this is
   * exactly the set this client's credential owns.
   *
   * why: the cap of 100 is far beyond the registrations Renkei maintains.
   */
  async listWebhooks(): Promise<Result<WebexWebhook[], 'WEBEX_API_ERROR'>> {
    const result = await this.get('/webhooks?max=100');
    if (!result.ok) return result;
    const items = result.val.items;
    if (!Array.isArray(items)) {
      return err('WEBEX_API_ERROR' as const, { message: 'webhooks response missing items' });
    }
    const hooks: WebexWebhook[] = [];
    for (const item of items) {
      if (!isRecord(item)) continue;
      const hook = readWebhook(item);
      if (hook) hooks.push(hook);
    }
    return ok(hooks);
  }

  async createWebhook(
    registration: WebhookRegistration
  ): Promise<Result<WebexWebhook, 'WEBEX_API_ERROR'>> {
    const result = await this.request('POST', '/webhooks', registration);
    if (!result.ok) return result;
    const hook = readWebhook(result.val);
    if (!hook) return err('WEBEX_API_ERROR' as const, { message: 'webhook response missing id' });
    return ok(hook);
  }

  async deleteWebhook(webhookId: string): Promise<Result<void, 'WEBEX_API_ERROR'>> {
    const result = await this.request('DELETE', `/webhooks/${encodeURIComponent(webhookId)}`);
    if (!result.ok) return result;
    return ok();
  }

  async getMe(): Promise<Result<WebexPerson, 'WEBEX_API_ERROR'>> {
    const result = await this.get('/people/me');
    if (!result.ok) return result;
    const body = result.val;

    const id = optionalString(body.id);
    if (!id) return err('WEBEX_API_ERROR' as const, { message: 'people/me response missing id' });

    const emails = Array.isArray(body.emails)
      ? body.emails.filter((value): value is string => typeof value === 'string')
      : [];

    return ok({ id, emails, displayName: optionalString(body.displayName) });
  }

  /**
   * why: never 1:1s, which always have exactly two members and so can
   * never be the solo room `sendNoteToSelf` is hunting for.
   */
  private async listGroupRooms(max = 100): Promise<Result<WebexRoom[], 'WEBEX_API_ERROR'>> {
    const result = await this.get(`/rooms?max=${max}&type=group&sortBy=lastactivity`);
    if (!result.ok) return result;
    const items = result.val.items;
    if (!Array.isArray(items)) {
      return err('WEBEX_API_ERROR' as const, { message: 'rooms response missing items' });
    }
    const rooms: WebexRoom[] = [];
    for (const item of items) {
      if (!isRecord(item)) continue;
      const room = readRoom(item);
      if (room) rooms.push(room);
    }
    return ok(rooms);
  }

  private async roomMemberCount(roomId: string): Promise<Result<number, 'WEBEX_API_ERROR'>> {
    const result = await this.get(`/memberships?roomId=${encodeURIComponent(roomId)}&max=2`);
    if (!result.ok) return result;
    const items = result.val.items;
    if (!Array.isArray(items)) {
      return err('WEBEX_API_ERROR' as const, { message: 'memberships response missing items' });
    }
    return ok(items.length);
  }

  private async createRoom(title: string): Promise<Result<{ id: string }, 'WEBEX_API_ERROR'>> {
    const result = await this.request('POST', '/rooms', { title });
    if (!result.ok) return result;
    const id = optionalString(result.val.id);
    if (!id) return err('WEBEX_API_ERROR' as const, { message: 'room response missing id' });
    return ok({ id });
  }

  /**
   * vendor: WebEx cannot deliver a 1:1 message to your own address, so the
   * way to message yourself is a group room containing only you.
   *
   * why: title matches are probed first, so the space this creates is
   * found on the first probe of every later call.
   *
   * why: a from-scratch twin of the `webex_note_to_self` MCP tool
   * (apps/web/lib/mcp-tools/webex/index.ts), for callers with no MCP
   * session of their own to call that tool through: the interactive
   * worker's run-failure notifier, and the upload executor carrying a
   * file the user asked to have sent to themself.
   */
  async sendNoteToSelf(
    markdown: string,
    file?: OutgoingFile
  ): Promise<Result<{ id: string; roomId: string }, 'WEBEX_API_ERROR'>> {
    const roomsResult = await this.listGroupRooms(100);
    if (!roomsResult.ok) return roomsResult;
    const titled = (room: WebexRoom) =>
      (room.title ?? '').trim().toLowerCase() === NOTE_TO_SELF_TITLE.toLowerCase();
    const candidates = [
      ...roomsResult.val.filter(titled),
      ...roomsResult.val.filter((room) => !titled(room)),
    ];

    let roomId = '';
    for (const room of candidates.slice(0, SOLO_PROBE_CAP)) {
      const countResult = await this.roomMemberCount(room.id);
      if (!countResult.ok) return countResult;
      if (countResult.val === 1) {
        roomId = room.id;
        break;
      }
    }

    if (!roomId) {
      const created = await this.createRoom(NOTE_TO_SELF_TITLE);
      if (!created.ok) return created;
      roomId = created.val.id;
    }

    const sent = await this.postMessage({ roomId, markdown, ...(file ? { file } : {}) });
    if (!sent.ok) return sent;
    return ok({ id: sent.val.id, roomId });
  }
}

/**
 * invariant: the connector_configs row holding the org's WebEx bot, a bot
 * created at developer.webex.com whose long-lived token Renkei posts notes
 * to people with. Optional, and separate from 'webex-user' (the
 * Integration people grant their own access through).
 *
 * security: every read still runs as the person; the bot only ever speaks
 * to them.
 */
export const WEBEX_BOT_CONNECTOR = 'webex-bot';

export interface NoteDelivery {
  id: string;
  roomId: string;
  /**
   * vendor: 'bot' is a direct message from the org's bot, a different
   * author, so WebEx shows it unread and raises its own notification.
   * 'self' was posted into the person's solo "Note to Self" space with
   * their own token, which WebEx treats as already read the moment it
   * lands.
   */
  via: 'bot' | 'self';
}

export interface NoteToPerson {
  /** invariant: null when no bot is configured, which falls straight through to the solo space. */
  bot: Pick<WebexClient, 'postMessage'> | null;

  user: Pick<WebexClient, 'sendNoteToSelf'>;
  /** invariant: the person's WebEx address, the bot's only way to reach them; null when unknown. */
  personEmail: string | null;
  markdown: string;
}

/**
 * vendor: a note a person posts to themself is authored by them, so WebEx
 * treats it as read the instant it lands and shows no badge, and the
 * public API has no way to mark it unread again. A message from the bot
 * is somebody else's, so it arrives unread with a native notification.
 * That is the one reason the bot exists.
 *
 * invariant: when the bot cannot deliver (a token WebEx revoked, an org
 * policy that blocks bots from messaging this person) the solo space
 * still gets the note. Reach degrades; the note is never lost.
 */
export async function sendNoteToPerson(
  note: NoteToPerson
): Promise<Result<NoteDelivery, 'WEBEX_API_ERROR'>> {
  if (note.bot && note.personEmail) {
    const sent = await note.bot.postMessage({
      toPersonEmail: note.personEmail,
      markdown: note.markdown,
    });
    // why: a 1:1 send always lands in a room; an answer without one is a
    // malformed success, treated like a failure so the fallback still runs.
    if (sent.ok && sent.val.roomId) {
      return ok({ id: sent.val.id, roomId: sent.val.roomId, via: 'bot' as const });
    }
  }
  const sent = await note.user.sendNoteToSelf(note.markdown);
  if (!sent.ok) return sent;
  return ok({ ...sent.val, via: 'self' as const });
}

/** vendor: WebEx refuses with `{message, trackingId}`; the tracking id is what WebEx support asks for. */
async function webexErrorDetail(response: Response): Promise<string> {
  const parsed: unknown = await response.json().catch(() => null);
  if (!isRecord(parsed)) return '';
  const message = typeof parsed.message === 'string' ? parsed.message.slice(0, 300) : '';
  const tracking = typeof parsed.trackingId === 'string' ? parsed.trackingId : '';
  if (!message && !tracking) return '';
  return `: ${message}${tracking ? ` (trackingId ${tracking})` : ''}`;
}
