/**
 * security: this client for the Mirth worker (apps/worker-mirth) is the only
 * way any web surface reaches an organization's Mirth Connect servers. Those
 * usually live in private address space the web app's SSRF guard refuses by
 * design, so the web app never dials them. The worker does, against URLs it
 * resolves from the tenant's stored instance registry, on the caller's own
 * stored credential. This client only ever names a tenant, an instance, a
 * subject and an API path.
 *
 * invariant: DELEGATE_WORKER_URL and DELEGATE_WORKER_API_KEY are absent or set
 * together (the delegate forwards to the worker; see `config()`). A missing
 * pair means every operation answers 'unconfigured': Mirth is down, never open.
 *
 * why: errors keep the worker's tag and message so each surface phrases its own
 * refusals; `mirthClientFailure` gives the REST routes one shared status and
 * string so a person and a model hear the same answer.
 */

import type { HttpMethod, MirthCredentials } from '@renkei/connector-mirth';
import { isRecord } from '@renkei/guards';

export type MirthClientError =
  | { kind: 'unconfigured' }
  | { kind: 'unreachable'; message: string }
  /** invariant: `type` is the worker's tag. */
  | { kind: 'op'; type: string; message: string | undefined; status: number };

export type MirthClientResult<T> = { ok: true; val: T } | { ok: false; err: MirthClientError };

/** why: enveloped so the upstream status survives. */
export interface WireApiResponse {
  status: number;
  contentType: string | null;
  /** invariant: the raw response text; JSON when the API answered JSON. */
  body: string;
}

export interface MirthTarget {
  instanceId: string;
  subject: string;
}

export interface MirthApiRequest {
  method: HttpMethod;
  /** example: '/channels/statuses', a route relative to /api. */
  path: string;
  /** invariant: encoded once by the worker; arrays repeat the key. */
  query?: Record<string, string | number | boolean | string[]>;
  /** invariant: a JSON value (serialized) or a raw string body. */
  body?: unknown;
  /** invariant: applies when `body` is a raw string; application/json by default. */
  contentType?: string;
  /** invariant: application/json by default. */
  accept?: string;
}

const REQUEST_TIMEOUT_MS = 90_000;

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function optStr(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * why: the worker is reached through the delegate (docs/delegate-key-design.md,
 * decision 2): `forward/mirth/<op>` on DELEGATE_WORKER_URL. This process holds
 * no key, so the delegate opens the person's credential and forwards the op to
 * the worker with it attached; the answer comes back as the worker gave it.
 * MIRTH_WORKER_URL is the delegate's setting now.
 */
function config(): { url: string; key: string } | null {
  const url = process.env.DELEGATE_WORKER_URL?.trim().replace(/\/$/, '');
  const key = process.env.DELEGATE_WORKER_API_KEY?.trim();
  if (!url || !key) return null;
  return { url: `${url}/v1/forward/mirth`, key };
}

export function mirthWorkerConfigured(): boolean {
  return config() !== null;
}

function unreachable(message: string): { ok: false; err: MirthClientError } {
  return { ok: false, err: { kind: 'unreachable', message } };
}

function malformed(): { ok: false; err: MirthClientError } {
  return unreachable('The Mirth worker answered with an unexpected shape.');
}

async function opFailure(response: Response): Promise<{ ok: false; err: MirthClientError }> {
  let type = 'internal';
  let message: string | undefined;
  try {
    const parsed: unknown = await response.json();
    if (isRecord(parsed) && isRecord(parsed.error)) {
      type = str(parsed.error.type) || 'internal';
      message = optStr(parsed.error.message);
    }
  } catch {
    // why: a non-JSON failure body keeps the generic tag.
  }
  // why: the delegate answers `unconfigured` when it has no address for this
  // worker. To a caller that is the same "service not configured" it used to
  // read off its own missing env, so it keeps that shape.
  if (type === 'unconfigured') return { ok: false, err: { kind: 'unconfigured' } };
  return { ok: false, err: { kind: 'op', type, message, status: response.status } };
}

async function callOp(op: string, body: unknown): Promise<MirthClientResult<unknown>> {
  const cfg = config();
  if (!cfg) return { ok: false, err: { kind: 'unconfigured' } };
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/${op}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) return opFailure(response);
  try {
    return { ok: true, val: await response.json() };
  } catch {
    return unreachable('The Mirth worker answered an unreadable response.');
  }
}

export async function mirthApi(
  target: MirthTarget,
  request: MirthApiRequest
): Promise<MirthClientResult<WireApiResponse>> {
  const result = await callOp('api', { ...target, ...request });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || typeof value.status !== 'number' || typeof value.body !== 'string') {
    return malformed();
  }
  return {
    ok: true,
    val: {
      status: value.status,
      contentType: optStr(value.contentType) ?? null,
      body: value.body,
    },
  };
}

export interface TestConnectionPayload {
  instanceId: string;
  credentials: MirthCredentials;
}

export async function mirthTestConnection(
  payload: TestConnectionPayload
): Promise<MirthClientResult<{ username: string; version: string | null }>> {
  const result = await callOp('test-connection', payload);
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || typeof value.username !== 'string') return malformed();
  return { ok: true, val: { username: value.username, version: optStr(value.version) ?? null } };
}

export interface ProbeResult {
  ok: boolean;
  status?: number;
  version: string | null;
  error?: string;
}

export async function mirthProbe(
  target:
    | { instanceId: string }
    | {
        unsaved: {
          baseUrl: string;
          tlsVerify: boolean;
          caPem?: string | null;
          allowInsecureHttp: boolean;
        };
      }
): Promise<MirthClientResult<ProbeResult>> {
  const result = await callOp('probe', { ...target });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || typeof value.ok !== 'boolean') return malformed();
  return {
    ok: true,
    val: {
      ok: value.ok,
      status: typeof value.status === 'number' ? value.status : undefined,
      version: optStr(value.version) ?? null,
      error: optStr(value.error),
    },
  };
}

/** why: a courtesy on disconnect, best effort. */
export async function mirthLogout(target: MirthTarget): Promise<boolean> {
  const result = await callOp('logout', target);
  return result.ok && isRecord(result.val) && result.val.loggedOut === true;
}

/**
 * why: one shared mapping from a client error to an HTTP answer, so a person on
 * the connectors page and a model over MCP hear the same refusal.
 */
export function mirthClientFailure(error: MirthClientError): { status: number; message: string } {
  if (error.kind === 'unconfigured') {
    return { status: 503, message: 'The Mirth service is not configured on this deployment' };
  }
  if (error.kind === 'unreachable') {
    return { status: 502, message: 'The Mirth service cannot be reached' };
  }
  switch (error.type) {
    case 'no_instance':
      return { status: 404, message: 'Not found' };
    case 'not_connected':
      return {
        status: 403,
        message:
          'You have not connected this Mirth instance — add your credentials on the Connectors page',
      };
    case 'login_failed':
      return { status: 403, message: 'The Mirth server rejected these credentials' };
    case 'bad_credentials':
      return {
        status: 503,
        message: 'Your stored credentials for this instance cannot be read — reconnect it',
      };
    case 'store':
      return { status: 500, message: 'Could not read Mirth connections' };
    case 'timeout':
      return { status: 504, message: 'The Mirth server did not answer in time' };
    case 'unreachable':
      return { status: 502, message: error.message ?? 'The Mirth server could not be reached' };
    default:
      return { status: error.status, message: error.message ?? error.type };
  }
}
