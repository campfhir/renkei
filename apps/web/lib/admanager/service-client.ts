/**
 * security: this client for the ADManager Plus worker (apps/worker-admanager)
 * is the only way any web surface reaches an organization's ADManager Plus
 * servers. Those usually live in private address space the web app's SSRF guard
 * refuses by design, so the web app never dials them: the worker does, against
 * URLs it resolves from the tenant's stored instance registry, on the caller's
 * own stored authtoken. This client only ever names a tenant, an instance, a
 * subject, and an API path.
 *
 * invariant: DELEGATE_WORKER_URL and DELEGATE_WORKER_API_KEY are absent or set
 * together; a missing pair means every operation answers 'unconfigured'.
 * ADManager Plus is down, never open.
 *
 * why: errors keep the worker's tag and message so each surface phrases its own
 * refusals; `admanagerClientFailure` gives the REST routes one shared mapping
 * so a person and a model hear the same answer.
 */

import type { HttpMethod, AdManagerCredentials } from '@renkei/connector-admanager';
import { isRecord } from '@renkei/guards';

export type AdManagerClientError =
  | { kind: 'unconfigured' }
  /** invariant: 'unreachable' also covers a worker that answered garbage. */
  | { kind: 'unreachable'; message: string }
  /** invariant: `type` is the worker's tag. */
  | { kind: 'op'; type: string; message: string | undefined; status: number };

export type AdManagerClientResult<T> =
  { ok: true; val: T } | { ok: false; err: AdManagerClientError };

/** why: enveloped so the upstream status survives. */
export interface WireApiResponse {
  status: number;
  contentType: string | null;
  /** invariant: the raw response text; JSON when the API answered JSON. */
  body: string;
}

export interface AdManagerTarget {
  instanceId: string;
  subject: string;
}

export interface AdManagerApiRequest {
  method: HttpMethod;
  /** example: an absolute API route, '/api/v2/users'. */
  path: string;
  /** invariant: encoded once by the worker; arrays repeat the key. */
  query?: Record<string, string | number | boolean | string[]>;
  /** invariant: a JSON value (serialized) or a raw string body. */
  body?: unknown;
  /** invariant: defaults to application/json. */
  accept?: string;
}

const REQUEST_TIMEOUT_MS = 45_000;

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function optStr(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * security: the worker is reached through the delegate
 * (docs/delegate-key-design.md, decision 2): `forward/admanager/<op>` on
 * DELEGATE_WORKER_URL. The delegate opens the person's credential, forwards the
 * op to the worker with it attached, and returns the worker's answer; this
 * process holds no key. ADMANAGER_WORKER_URL is the delegate's setting now.
 */
function config(): { url: string; key: string } | null {
  const url = process.env.DELEGATE_WORKER_URL?.trim().replace(/\/$/, '');
  const key = process.env.DELEGATE_WORKER_API_KEY?.trim();
  if (!url || !key) return null;
  return { url: `${url}/v1/forward/admanager`, key };
}

export function admanagerWorkerConfigured(): boolean {
  return config() !== null;
}

function unreachable(message: string): { ok: false; err: AdManagerClientError } {
  return { ok: false, err: { kind: 'unreachable', message } };
}

function malformed(): { ok: false; err: AdManagerClientError } {
  return unreachable('The ADManager Plus worker answered with an unexpected shape.');
}

async function opFailure(response: Response): Promise<{ ok: false; err: AdManagerClientError }> {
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

async function callOp(op: string, body: unknown): Promise<AdManagerClientResult<unknown>> {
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
    return unreachable('The ADManager Plus worker answered an unreadable response.');
  }
}

export async function admanagerApi(
  target: AdManagerTarget,
  request: AdManagerApiRequest
): Promise<AdManagerClientResult<WireApiResponse>> {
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
  credentials: AdManagerCredentials;
}

/**
 * invariant: the connect flow's validation probes with an authtoken that is not
 * saved yet.
 */
export async function admanagerTestConnection(
  payload: TestConnectionPayload
): Promise<AdManagerClientResult<{ ok: true }>> {
  const result = await callOp('test-connection', payload);
  if (!result.ok) return result;
  return { ok: true, val: { ok: true } };
}

export interface ProbeResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export async function admanagerProbe(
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
): Promise<AdManagerClientResult<ProbeResult>> {
  const result = await callOp('probe', { ...target });
  if (!result.ok) return result;
  const value = result.val;
  if (!isRecord(value) || typeof value.ok !== 'boolean') return malformed();
  return {
    ok: true,
    val: {
      ok: value.ok,
      status: typeof value.status === 'number' ? value.status : undefined,
      error: optStr(value.error),
    },
  };
}

/**
 * why: one shared mapping, so a person on the connectors page and a model over
 * MCP hear the same refusal.
 */
export function admanagerClientFailure(error: AdManagerClientError): {
  status: number;
  message: string;
} {
  if (error.kind === 'unconfigured') {
    return {
      status: 503,
      message: 'The ADManager Plus service is not configured on this deployment',
    };
  }
  if (error.kind === 'unreachable') {
    return { status: 502, message: 'The ADManager Plus service cannot be reached' };
  }
  switch (error.type) {
    case 'no_instance':
      return { status: 404, message: 'Not found' };
    case 'not_connected':
      return {
        status: 403,
        message:
          'You have not connected this ADManager Plus instance — add your authtoken on the Connectors page',
      };
    case 'bad_credentials':
      return {
        status: 503,
        message:
          'Your stored authtoken for this instance cannot be read or was rejected — reconnect it',
      };
    case 'store':
      return { status: 500, message: 'Could not read ADManager Plus connections' };
    case 'timeout':
      return { status: 504, message: 'The ADManager Plus server did not answer in time' };
    case 'unreachable':
      return {
        status: 502,
        message: error.message ?? 'The ADManager Plus server could not be reached',
      };
    default:
      return { status: error.status, message: error.message ?? error.type };
  }
}
