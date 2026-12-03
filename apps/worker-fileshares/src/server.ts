/**
 * The fileshare worker's HTTP surface — how the web app reaches SMB/SFTP
 * without ever opening a protocol session in a request handler.
 *
 * Plain node:http on purpose: a handful of POST endpoints and a health
 * check need no framework, and this process's whole point is to stay small
 * and isolated. Two rules shape everything here:
 *
 *  - The service layer (@renkei/connector-fileshares) is the authority.
 *    This file parses, dispatches, and serializes; credential resolution
 *    and byte caps run inside the service functions, and authorization
 *    itself belongs to the file server judging the caller's own account —
 *    so a bug here can produce a wrong status code but not a wrong
 *    permission.
 *  - The bearer key is the trust boundary. Callers holding
 *    FILESHARES_WORKER_API_KEY are the web app, which has already
 *    authenticated its user (`subject`) — every operation runs on that
 *    person's own stored credential, which only THIS process decrypts. No
 *    key configured means no service — fail closed, never open. Keys are
 *    comma-separated so a rotation can overlap, the LOG_SHIP_API_KEY
 *    convention.
 *
 * File bytes travel as raw request/response bodies (read answers
 * octet-stream, write accepts it), never as JSON-wrapped base64 — the same
 * rule the MCP upload flow keeps.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { getOrgSettings } from '@renkei/settings';
import { authorized, readBody, sendJson, str } from '@renkei/worker-kit';
import {
  parseShareCredentials,
  type ShareCredentials,
  serviceListFolder,
  serviceMakeFolder,
  serviceMoveEntry,
  servicePreviewRemove,
  serviceReadFile,
  serviceRemoveEntry,
  serviceRenameEntry,
  serviceStatEntry,
  serviceTestConnection,
  serviceWriteFile,
  serviceWritePart,
  serviceDiscardPart,
} from '@renkei/connector-fileshares';
import type { ServiceDeps, ServiceError, SubjectTarget } from '@renkei/connector-fileshares';
import { actorAttrs } from '@renkei/db';
import { logger } from './logger';
import { isRecord } from '@renkei/guards';

export interface FileshareServerDeps {
  /** Accepted bearer keys; empty means every request is refused. */
  apiKeys: string[];
  /**
   * The per-tenant transfer ceiling (the org's attachment limit). Injected
   * so tests need no settings store; production uses orgTransferLimit.
   */
  maxTransferBytes?: () => Promise<number>;
  /** The largest file `/v1/write-part` takes in pieces; production uses orgUploadLimit. */
  maxUploadBytes?: () => Promise<number>;
}

const DEFAULT_TRANSFER_BYTES = 20_971_520;
/** Operation requests are small JSON; anything bigger is not one of ours. */
const MAX_JSON_BYTES = 1_048_576;

export async function orgTransferLimit(): Promise<number> {
  const settings = await getOrgSettings();
  return settings.ok ? settings.val.maxAttachmentBytes : DEFAULT_TRANSFER_BYTES;
}

/** The largest file a share takes in pieces: the organization's largest upload. */
export async function orgUploadLimit(): Promise<number> {
  const settings = await getOrgSettings();
  return settings.ok ? settings.val.maxUploadBytes : DEFAULT_TRANSFER_BYTES;
}

/** Map a service error tag onto the HTTP status this server answers. */
export function statusForServiceError(tag: ServiceError): number {
  switch (tag) {
    case 'no_share':
    case 'not_found':
      return 404;
    case 'access_denied':
    case 'not_connected':
      return 403;
    case 'bad_path':
      return 400;
    case 'too_large':
      return 413;
    case 'timeout':
      return 504;
    case 'exists':
    case 'not_empty':
      return 409;
    case 'bad_credentials':
      return 503;
    case 'store':
      return 500;
    default:
      return 502;
  }
}

const COMPONENT = 'worker-fileshares/server';

/** A malformed path or a person not yet connected is no failure of the share. */
const UNLOGGED_SERVICE_ERRORS: ReadonlySet<ServiceError> = new Set(['bad_path', 'not_connected']);

function sendServiceError(
  response: ServerResponse,
  error: { type: ServiceError; message?: string },
  context: { op: string; shareId: string; subject?: string; path?: string }
): void {
  if (!UNLOGGED_SERVICE_ERRORS.has(error.type)) {
    const log = error.type === 'store' ? logger.error.bind(logger) : logger.warn.bind(logger);
    // Synchronous on purpose (every handler returns through here); the
    // name lookup is cached and never throws, so the line follows at once.
    const subject = context.subject;
    void actorAttrs(subject).then((who) => {
      log(
        'the file share {op} request of {forWhom}{onPath} failed ({type}); the caller got {status}: {error}',
        {
          component: COMPONENT,
          ...context,
          ...(subject ? who : {}),
          forWhom: subject ? who.actor : 'an unnamed caller',
          onPath: context.path ? ` for ${context.path}` : '',
          type: error.type,
          status: statusForServiceError(error.type),
          error: error.message ?? error.type,
        }
      );
    });
  }
  sendJson(response, statusForServiceError(error.type), {
    error: { type: error.type, message: error.message },
  });
}

/**
 * The target plus the person's credential, which the delegate (the one
 * process that holds a key) opened and attached to the request. Absent,
 * the service answers `not_connected`: this process never reads a stored
 * credential itself.
 */
function targetOf(body: Record<string, unknown>): SubjectTarget | null {
  const shareId = str(body.shareId);
  const subject = str(body.subject);
  if (!shareId || !subject) return null;
  return { shareId, subject, credentials: parseShareCredentials(body.credentials) };
}

/** For the raw `write` op, whose body is the file: the credential rides in a header. */
function credentialsFromHeader(value: string | string[] | undefined): ShareCredentials | null {
  const text = Array.isArray(value) ? value[0] : value;
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parseShareCredentials(parsed);
  } catch {
    return null;
  }
}

function iso(date: Date | null): string | null {
  return date ? date.toISOString() : null;
}

type JsonHandler = (
  deps: ServiceDeps,
  body: Record<string, unknown>,
  response: ServerResponse
) => Promise<void>;

function makeJsonHandlers(transferLimit: () => Promise<number>): Record<string, JsonHandler> {
  return {
    async list(deps, body, response) {
      const target = targetOf(body);
      if (!target) return sendJson(response, 400, { error: { type: 'bad_request' } });
      const listed = await serviceListFolder(deps, target, str(body.path) || '/');
      if (!listed.ok)
        return sendServiceError(response, listed.err, {
          op: 'list',
          shareId: target.shareId,
          subject: target.subject,
          path: str(body.path),
        });
      sendJson(response, 200, {
        share: listed.val.share,
        path: listed.val.path,
        entries: listed.val.entries.map((entry) => ({
          name: entry.name,
          path: entry.path,
          kind: entry.kind,
          size: entry.size,
          modifiedAt: iso(entry.modifiedAt),
        })),
      });
    },

    async stat(deps, body, response) {
      const target = targetOf(body);
      if (!target) return sendJson(response, 400, { error: { type: 'bad_request' } });
      const stats = await serviceStatEntry(deps, target, str(body.path));
      if (!stats.ok)
        return sendServiceError(response, stats.err, {
          op: 'stat',
          shareId: target.shareId,
          subject: target.subject,
          path: str(body.path),
        });
      sendJson(response, 200, {
        share: stats.val.share,
        path: stats.val.path,
        kind: stats.val.kind,
        size: stats.val.size,
        modifiedAt: iso(stats.val.modifiedAt),
        createdAt: iso(stats.val.createdAt),
        owner: stats.val.owner,
        group: stats.val.group,
      });
    },

    async read(deps, body, response) {
      const target = targetOf(body);
      if (!target) return sendJson(response, 400, { error: { type: 'bad_request' } });
      const limit = await transferLimit();
      const requested =
        typeof body.maxBytes === 'number' && body.maxBytes > 0 ? body.maxBytes : limit;
      const content = await serviceReadFile(
        deps,
        target,
        str(body.path),
        Math.min(requested, limit)
      );
      if (!content.ok)
        return sendServiceError(response, content.err, {
          op: 'read',
          shareId: target.shareId,
          subject: target.subject,
          path: str(body.path),
        });
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': content.val.bytes.byteLength,
        'x-fileshare-name': encodeURIComponent(content.val.share.name),
      });
      response.end(Buffer.from(content.val.bytes));
    },

    async mkdir(deps, body, response) {
      const target = targetOf(body);
      if (!target) return sendJson(response, 400, { error: { type: 'bad_request' } });
      const made = await serviceMakeFolder(deps, target, str(body.path));
      if (!made.ok)
        return sendServiceError(response, made.err, {
          op: 'mkdir',
          shareId: target.shareId,
          subject: target.subject,
          path: str(body.path),
        });
      sendJson(response, 200, { share: made.val.share, path: made.val.path });
    },

    async remove(deps, body, response) {
      const target = targetOf(body);
      if (!target) return sendJson(response, 400, { error: { type: 'bad_request' } });
      const removed = await serviceRemoveEntry(deps, target, str(body.path));
      if (!removed.ok)
        return sendServiceError(response, removed.err, {
          op: 'remove',
          shareId: target.shareId,
          subject: target.subject,
          path: str(body.path),
        });
      sendJson(response, 200, { share: removed.val.share, path: removed.val.path });
    },

    async 'discard-part'(deps, body, response) {
      const target = targetOf(body);
      if (!target) return sendJson(response, 400, { error: { type: 'bad_request' } });
      const dropped = await serviceDiscardPart(deps, target, str(body.path));
      if (!dropped.ok)
        return sendServiceError(response, dropped.err, {
          op: 'discard-part',
          shareId: target.shareId,
          subject: target.subject,
          path: str(body.path),
        });
      sendJson(response, 200, { share: dropped.val.share, path: dropped.val.path });
    },

    async 'remove-preview'(deps, body, response) {
      const target = targetOf(body);
      if (!target) return sendJson(response, 400, { error: { type: 'bad_request' } });
      const preview = await servicePreviewRemove(deps, target, str(body.path));
      if (!preview.ok)
        return sendServiceError(response, preview.err, {
          op: 'remove-preview',
          shareId: target.shareId,
          subject: target.subject,
          path: str(body.path),
        });
      sendJson(response, 200, {
        share: preview.val.share,
        path: preview.val.path,
        kind: preview.val.kind,
        size: preview.val.size,
        modifiedAt: iso(preview.val.modifiedAt),
      });
    },

    async move(deps, body, response) {
      const target = targetOf(body);
      if (!target) return sendJson(response, 400, { error: { type: 'bad_request' } });
      const moved = await serviceMoveEntry(deps, target, str(body.path), str(body.toFolder) || '/');
      if (!moved.ok)
        return sendServiceError(response, moved.err, {
          op: 'move',
          shareId: target.shareId,
          subject: target.subject,
          path: str(body.path),
        });
      sendJson(response, 200, {
        share: moved.val.share,
        path: moved.val.path,
        unchanged: moved.val.unchanged,
      });
    },

    async rename(deps, body, response) {
      const target = targetOf(body);
      if (!target) return sendJson(response, 400, { error: { type: 'bad_request' } });
      const renamed = await serviceRenameEntry(deps, target, str(body.path), str(body.newName));
      if (!renamed.ok)
        return sendServiceError(response, renamed.err, {
          op: 'rename',
          shareId: target.shareId,
          subject: target.subject,
          path: str(body.path),
        });
      sendJson(response, 200, {
        share: renamed.val.share,
        path: renamed.val.path,
        unchanged: renamed.val.unchanged,
      });
    },

    async 'test-connection'(deps, body, response) {
      // The connect flow's validation: a person's unsaved credential
      // crosses the authenticated seam once, is re-validated here at the
      // trust boundary, and is tried against the STORED share before the
      // web app seals and saves it.
      const shareId = str(body.shareId);
      const credentials = parseShareCredentials(body.credentials);
      if (!shareId || !credentials) {
        return sendJson(response, 400, { error: { type: 'bad_request' } });
      }
      const tested = await serviceTestConnection(deps, shareId, credentials);
      if (!tested.ok)
        return sendServiceError(response, tested.err, { op: 'test-connection', shareId });
      sendJson(response, 200, {
        entries: tested.val.entries,
        ...(tested.val.hostKey ? { hostKey: tested.val.hostKey } : {}),
      });
    },
  };
}

export function createFileshareServer(deps: FileshareServerDeps): Server {
  const serviceDeps: ServiceDeps = {};
  const transferLimit = deps.maxTransferBytes ?? orgTransferLimit;
  const uploadLimit = deps.maxUploadBytes ?? orgUploadLimit;
  const jsonHandlers = makeJsonHandlers(transferLimit);

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://fileshares.internal');

    if (request.method === 'GET' && url.pathname === '/health') {
      return sendJson(response, 200, { ok: true });
    }
    if (!authorized(request, deps.apiKeys)) {
      return sendJson(response, 401, { error: { type: 'unauthorized' } });
    }
    if (request.method !== 'POST') {
      return sendJson(response, 405, { error: { type: 'method_not_allowed' } });
    }

    // Write is the one endpoint whose body IS the file: metadata rides the
    // query string so the payload needs no envelope (and no base64 tax).
    if (url.pathname === '/v1/write') {
      const target: SubjectTarget = {
        shareId: url.searchParams.get('shareId') ?? '',
        subject: url.searchParams.get('subject') ?? '',
        credentials: credentialsFromHeader(request.headers['x-fileshare-credentials']),
      };
      const path = url.searchParams.get('path') ?? '';
      if (!target.shareId || !target.subject || !path) {
        return sendJson(response, 400, { error: { type: 'bad_request' } });
      }
      const limit = await transferLimit();
      const body = await readBody(request, limit);
      if (body === null) {
        return sendJson(response, 413, {
          error: { type: 'too_large', message: `The file exceeds the ${limit}-byte limit.` },
        });
      }
      if (body.byteLength === 0) {
        return sendJson(response, 400, { error: { type: 'bad_request' } });
      }
      const written = await serviceWriteFile(
        serviceDeps,
        target,
        path,
        new Uint8Array(body),
        limit
      );
      if (!written.ok) {
        return sendServiceError(response, written.err, {
          op: 'write',
          shareId: target.shareId,
          subject: target.subject,
          path,
        });
      }
      return sendJson(response, 200, { share: written.val.share, path: written.val.path });
    }

    // A file in pieces (serviceWritePart): the body is one piece, passed
    // on to the share as it arrives and never held; `offset` and `total`
    // say where it goes. A piece that starts elsewhere is answered 409
    // with where the share's copy ends.
    if (url.pathname === '/v1/write-part') {
      const target: SubjectTarget = {
        shareId: url.searchParams.get('shareId') ?? '',
        subject: url.searchParams.get('subject') ?? '',
        credentials: credentialsFromHeader(request.headers['x-fileshare-credentials']),
      };
      const path = url.searchParams.get('path') ?? '';
      const offset = Number(url.searchParams.get('offset') ?? '');
      const total = Number(url.searchParams.get('total') ?? '');
      if (
        !target.shareId ||
        !target.subject ||
        !path ||
        !Number.isSafeInteger(offset) ||
        !Number.isSafeInteger(total)
      ) {
        return sendJson(response, 400, { error: { type: 'bad_request' } });
      }
      const written = await serviceWritePart(
        serviceDeps,
        target,
        path,
        { offset, total, source: request },
        await uploadLimit()
      );
      if (!written.ok) {
        // What is left of the body is not wanted; let the sender finish.
        request.resume();
        return sendServiceError(response, written.err, {
          op: 'write-part',
          shareId: target.shareId,
          subject: target.subject,
          path,
        });
      }
      if (written.val.moved) {
        request.resume();
        return sendJson(response, 409, {
          error: { type: 'offset_mismatch', message: 'The next piece starts elsewhere.' },
          offset: written.val.offset,
        });
      }
      return sendJson(response, 200, {
        share: written.val.share,
        path: written.val.path,
        offset: written.val.offset,
        done: written.val.done,
      });
    }

    const op = url.pathname.startsWith('/v1/') ? url.pathname.slice('/v1/'.length) : '';
    const handler = jsonHandlers[op];
    if (!handler) {
      return sendJson(response, 404, { error: { type: 'unknown_operation' } });
    }
    const raw = await readBody(request, MAX_JSON_BYTES);
    if (raw === null) {
      return sendJson(response, 413, { error: { type: 'too_large' } });
    }
    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8') || '{}');
    } catch {
      return sendJson(response, 400, { error: { type: 'bad_request' } });
    }
    if (!isRecord(body)) {
      return sendJson(response, 400, { error: { type: 'bad_request' } });
    }
    await handler(serviceDeps, body, response);
  }

  return createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      logger.error('a file share op threw before it answered; the caller got a 500: {error}', {
        component: COMPONENT,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      if (!response.headersSent) {
        sendJson(response, 500, { error: { type: 'internal' } });
      } else {
        response.end();
      }
    });
  });
}
