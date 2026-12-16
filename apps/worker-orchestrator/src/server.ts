/**
 * security: this surface is bearer-authenticated
 * (SANDBOX_ORCHESTRATOR_API_KEY). The answer to `/v1/ensure` carries a
 * sandbox's key, so it is for the processes that already hold the one
 * shared sandbox key, the web app and the queue worker, and nothing else.
 * A sandbox's own key (`authorization: Bearer <key>` with `x-sandbox-id`)
 * opens only `/sandbox/v1/*`. What a sandbox's worker is started with is
 * handed over sealed under that sandbox's key, never in its environment.
 *
 * invariant: `/health` gives capabilities in the shape of the sandbox
 * worker's own /health, so the client's feature check reads either alike.
 * `/unavailable/<why>/…` refuses in the sandbox worker's error shape:
 * `starting` is 503 `sandbox_starting`, anything else 502
 * `sandbox_unavailable` (packages/sandbox-client routing.ts says why).
 *
 * why: `/v1/check` answers at once with a job because the test takes
 * minutes; one runs at a time, and a second request is answered with it.
 * A sandbox holds no database connection, so its data store calls run
 * here, each held to the subjects that sandbox serves
 * (@renkei/db store/remote.ts).
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  SANDBOX_STORE_POLICY,
  StoreCallRefused,
  decodeWire,
  dispatchStoreCall,
  encodeWire,
  type DataStore,
  type SandboxKind,
  type SandboxState,
  type SandboxStore,
} from '@renkei/db';
import { isRecord } from '@renkei/guards';
import {
  Orchestrator,
  OrchestratorError,
  type DiskImageStatus,
  type OrchestratorErrorType,
  type TrialSandboxes,
} from '@renkei/sandbox-orchestrator';
import { matchApiKey, readBody, sendJson } from '@renkei/worker-kit';
import type { CheckJobs, CheckRun } from './check-jobs';
import { logger } from './logger';

const COMPONENT = 'worker-orchestrator/server';
const MAX_BODY_BYTES = 262_144;
/** why: a store call's arguments are rows of metadata, never file bytes. */
const MAX_STORE_BODY_BYTES = 4 * 1_048_576;
const LIST_LIMIT = 1_000;
const LISTED: SandboxState[] = [
  'provisioning',
  'running',
  'suspending',
  'suspended',
  'resuming',
  'deleting',
];

type ErrorType =
  | OrchestratorErrorType
  | 'unauthorized'
  | 'method_not_allowed'
  | 'unknown_operation'
  | 'too_large'
  | 'internal';

const STATUS: Record<ErrorType, number> = {
  bad_request: 400,
  unauthorized: 401,
  unknown_operation: 404,
  method_not_allowed: 405,
  too_large: 413,
  internal: 500,
  provider: 502,
  // why: not an outage. The sandbox is coming up, and the same call a moment later is served.
  starting: 503,
};

function sendError(response: ServerResponse, type: ErrorType, message?: string): void {
  sendJson(response, STATUS[type], { error: { type, ...(message ? { message } : {}) } });
}

export interface OrchestratorServerDeps {
  apiKeys: readonly string[];
  /** invariant: throws an OrchestratorError saying why when no orchestrator is in force. */
  orchestrator: () => Orchestrator;

  status: () => {
    provider: string | null;
    problem: string | null;

    image?: DiskImageStatus | null;
  };

  prepareImage?: () => Promise<{
    provider: string | null;
    problem: string | null;
    image?: DiskImageStatus | null;
  }>;
  store: () => SandboxStore;

  dataStore: () => DataStore;
  /**
   * why: a test sandbox's bootstrap and store calls are let in like any
   * sandbox's, whether or not an orchestrator is in force: the setup being
   * tried may not be saved yet.
   */
  trials?: TrialSandboxes;
  /** invariant: a null candidate means the stored configuration. */
  check: (
    candidate: {
      settings: Record<string, unknown>;
      secrets: Record<string, string>;
    } | null,
    progress: CheckRun
  ) => Promise<{ ok: boolean; detail: string }>;

  checks: CheckJobs;
}

export function createOrchestratorServer(deps: OrchestratorServerDeps): Server {
  async function handleSandbox(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL
  ): Promise<void> {
    if (request.method !== 'POST') return sendError(response, 'method_not_allowed');
    const id = request.headers['x-sandbox-id'];
    const header = request.headers.authorization?.trim() ?? '';
    const key = header.slice(0, 7).toLowerCase() === 'bearer ' ? header.slice(7).trim() : '';
    const sandboxId = typeof id === 'string' ? id : '';
    // security: a test sandbox (Test connection) is known to this process
    // alone, and serves nobody: its store calls are held to no subjects at all.
    const trial = deps.trials?.authenticate(sandboxId, key) ?? null;
    let caller: { id: string; kind: SandboxKind; routeKey: string; subjects: string[] };
    let sealed: () => string | null;
    if (trial) {
      caller = { id: trial.id, kind: trial.kind, routeKey: 'test sandbox', subjects: [] };
      sealed = () => deps.trials?.sealedEnvironment(trial.id) ?? null;
    } else {
      // why: with no orchestrator in force there is no sandbox to be.
      if (deps.status().problem) return sendError(response, 'unauthorized');
      // security: which sandbox is asking is settled before anything is read.
      // Whatever was presented goes to the one check that decides: the key must
      // be the one derived for that id, compared in constant time, and the
      // sandbox must exist (the orchestrator's `authenticate`). A missing id or
      // key is simply a pair that does not match.
      const sandbox = await deps.orchestrator().authenticate(sandboxId, key);
      if (sandbox === null) return sendError(response, 'unauthorized');
      caller = {
        id: sandbox.id,
        kind: sandbox.kind,
        routeKey: sandbox.routeKey,
        subjects: Orchestrator.servedBy(sandbox),
      };
      sealed = () => deps.orchestrator().sealedEnvironment(sandbox.id);
    }

    if (url.pathname === '/sandbox/v1/bootstrap') {
      request.resume();
      const environment = sealed();
      if (environment === null) return sendError(response, 'unauthorized');
      return sendJson(response, 200, { sealed: environment });
    }
    if (url.pathname === '/sandbox/v1/store') {
      const raw = await readBody(request, MAX_STORE_BODY_BYTES);
      if (raw === null) return sendError(response, 'too_large');
      let body: unknown;
      try {
        body = JSON.parse(raw.toString('utf8'));
      } catch {
        return sendError(response, 'bad_request');
      }
      if (
        !isRecord(body) ||
        typeof body.domain !== 'string' ||
        typeof body.method !== 'string' ||
        !Array.isArray(body.args)
      ) {
        return sendError(response, 'bad_request', 'domain, method and args are required');
      }
      const args = decodeWire(body.args);
      try {
        const result = await dispatchStoreCall(
          deps.dataStore(),
          SANDBOX_STORE_POLICY,
          { domain: body.domain, method: body.method, args: Array.isArray(args) ? args : [] },
          // security: held to this sandbox's own scope, the subjects it serves.
          { kind: caller.kind, subjects: caller.subjects }
        );
        return sendJson(response, 200, { ok: true, result: encodeWire(result) });
      } catch (error) {
        if (error instanceof StoreCallRefused) {
          logger.warn(
            'the sandbox for {scope} asked for {call}, which a sandbox may not; it was refused',
            {
              component: COMPONENT,
              sandbox: caller.id,
              scope: caller.routeKey,
              call: `${body.domain}.${body.method}`,
            }
          );
          return sendJson(response, 403, { ok: false, error: { message: error.message } });
        }
        // why: the call itself failed, as a query would. The caller gets the
        // code it may act on (a duplicate's SQLSTATE).
        const code = isRecord(error) && typeof error.code === 'string' ? error.code : undefined;
        const constraint =
          isRecord(error) && typeof error.constraint === 'string' ? error.constraint : undefined;
        return sendJson(response, 200, {
          ok: false,
          error: {
            message: error instanceof Error ? error.message : String(error),
            ...(code ? { code } : {}),
            ...(constraint ? { constraint } : {}),
          },
        });
      }
    }
    return sendError(response, 'unknown_operation');
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://orchestrator.internal');
    if (request.method === 'GET' && url.pathname === '/health') {
      const status = deps.status();
      const health = status.problem ? null : deps.orchestrator().health();
      return sendJson(response, 200, {
        ok: true,
        orchestrator: true,
        provider: status.provider,
        ...(status.problem ? { problem: status.problem } : {}),
        ...(status.image ? { image: status.image } : {}),
        ...(isRecord(health) && isRecord(health.capabilities)
          ? { capabilities: health.capabilities }
          : {}),
      });
    }
    if (url.pathname.startsWith('/sandbox/v1/')) return handleSandbox(request, response, url);
    if (!matchApiKey(request, deps.apiKeys)) return sendError(response, 'unauthorized');
    if (url.pathname.startsWith('/unavailable/')) {
      request.resume();
      const starting = url.pathname.startsWith('/unavailable/starting/');
      return sendJson(response, starting ? 503 : 502, {
        error: starting
          ? {
              type: 'sandbox_starting',
              message: 'The sandbox is still starting. Try again in a moment.',
            }
          : {
              type: 'sandbox_unavailable',
              message: 'The sandbox could not be started. Try again in a moment.',
            },
      });
    }
    if (request.method !== 'POST') return sendError(response, 'method_not_allowed');
    const raw = await readBody(request, MAX_BODY_BYTES);
    if (raw === null) return sendError(response, 'too_large');
    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8') || '{}');
    } catch {
      return sendError(response, 'bad_request');
    }
    if (!isRecord(body)) return sendError(response, 'bad_request');

    if (url.pathname === '/v1/image') {
      if (!deps.prepareImage) return sendError(response, 'unknown_operation');
      const status = await deps.prepareImage();
      return sendJson(response, 200, {
        provider: status.provider,
        ...(status.problem ? { problem: status.problem } : {}),
        ...(status.image ? { image: status.image } : {}),
      });
    }
    if (url.pathname === '/v1/check/status') {
      return sendJson(response, 200, { job: deps.checks.current() });
    }
    if (url.pathname === '/v1/check/cancel') {
      const id = typeof body.id === 'string' ? body.id : null;
      return sendJson(response, 200, { job: deps.checks.cancel(id) });
    }
    if (url.pathname === '/v1/check') {
      const secrets: Record<string, string> = {};
      if (isRecord(body.secrets)) {
        for (const [name, value] of Object.entries(body.secrets)) {
          if (typeof value === 'string') secrets[name] = value;
        }
      }
      const candidate = isRecord(body.settings) ? { settings: body.settings, secrets } : null;
      const job = deps.checks.start((progress) => deps.check(candidate, progress));
      return sendJson(response, 200, { job });
    }
    // invariant: everything below needs an orchestrator; without one this throws the reason.
    const orchestrator = deps.orchestrator();
    if (url.pathname === '/v1/ensure') {
      if (typeof body.key !== 'string')
        return sendError(response, 'bad_request', 'key is required');
      const endpoint = await orchestrator.ensure(body.key, {
        verify: body.verify === true,
        // security: the sandbox's own store calls are scoped to the subjects named here.
        subject: typeof body.subject === 'string' && body.subject ? body.subject : null,
      });
      return sendJson(response, 200, endpoint);
    }
    if (url.pathname === '/v1/remove') {
      if (typeof body.key !== 'string')
        return sendError(response, 'bad_request', 'key is required');
      const removed = await orchestrator.remove(body.key, 'removed on request');
      return sendJson(response, 200, { removed });
    }
    if (url.pathname === '/v1/expose' || url.pathname === '/v1/unexpose') {
      if (typeof body.key !== 'string' || typeof body.port !== 'number') {
        return sendError(response, 'bad_request', 'key and port are required');
      }
      if (url.pathname === '/v1/unexpose') {
        return sendJson(response, 200, {
          closed: await orchestrator.unexpose(body.key, body.port),
        });
      }
      const emails = Array.isArray(body.emails)
        ? body.emails.filter((email): email is string => typeof email === 'string')
        : [];
      const opened = await orchestrator.expose(body.key, body.port, emails);
      return sendJson(response, 200, { url: opened?.url ?? null });
    }
    if (url.pathname === '/v1/list') {
      const rows = await deps.store().list({ states: LISTED, limit: LIST_LIMIT });
      const sandboxes = [];
      for (const row of rows) {
        const endpoint = await orchestrator.endpointFor(row);
        sandboxes.push({
          id: row.id,
          routeKey: row.routeKey,
          kind: row.kind,
          provider: row.provider,
          state: row.state,
          createdAt: row.createdAt.toISOString(),
          lastActiveAt: row.lastActiveAt.toISOString(),
          ...(endpoint ? { url: endpoint.url, key: endpoint.key, headers: endpoint.headers } : {}),
        });
      }
      return sendJson(response, 200, { sandboxes });
    }
    return sendError(response, 'unknown_operation');
  }

  const server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (error instanceof OrchestratorError) {
        // why: not logged here, the orchestrator logs a failed make or resume itself.
        if (!response.headersSent) sendError(response, error.type, error.message);
        else response.end();
        return;
      }
      logger.error(
        'a request to the orchestrator failed unexpectedly: {error}; it was not served',
        {
          component: COMPONENT,
          error: error instanceof Error ? (error.stack ?? error.message) : String(error),
        }
      );
      if (!response.headersSent) sendError(response, 'internal');
      else response.end();
    });
  });
  // why: as every worker's server, the caller closes idle sockets, never this side.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  return server;
}
