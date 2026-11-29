/**
 * The Power BI REST API (https://api.powerbi.com/v1.0/myorg), as plain
 * calls over a fetch the caller supplies — in Renkei that is always the
 * delegate's authenticated fetch on the person's own Power BI grant
 * (`grantFetch({ provider: POWERBI, subject })`), so nothing here sees a
 * token.
 *
 * Three shapes of answer, each read once, here:
 *
 * - **JSON**, an object or an OData list (`{ value: [...] }`). Power BI
 *   does not page these listings.
 * - **Bytes**: a report exported as a .pbix file, and a DAX answer in
 *   Apache Arrow. Read whole, up to a cap the caller names.
 * - **Errors**, in the envelope `{ error: { code, message, "pbi.error" } }`;
 *   the person's words come from `message`, or the detail under `pbi.error`
 *   when Power BI left the message empty.
 */

import { asRecord, isRecord } from '@renkei/guards';

export const POWERBI_API_BASE = 'https://api.powerbi.com/v1.0/myorg';

/**
 * The API root a deployment talks to: Power BI's own, or a stand-in
 * (POWERBI_API_BASE_URL) for the browser suite, as FABRIC_API_BASE_URL
 * serves the Fabric tools. The delegate honours the same variable.
 */
export function powerbiApiBase(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.POWERBI_API_BASE_URL?.trim() ?? '';
  // Trailing slashes only: the scheme's own // stays.
  let end = raw.length;
  while (end > 0 && raw[end - 1] === '/') end -= 1;
  const configured = raw.slice(0, end);
  return configured ? `${configured}/v1.0/myorg` : POWERBI_API_BASE;
}

/** What a Power BI call is made with: a fetch that authenticates as the person. */
export type PowerBiFetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Thrown by a PowerBiFetch when the request never reached Power BI because
 * Renkei itself refused to send it (the delegate has no grant for the
 * person, or their key is locked) — reported in its own words rather than
 * as Power BI being unreachable or refusing.
 */
export class PowerBiRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PowerBiRefusal';
  }
}

/** `status` is Power BI's when it answered; absent when it was unreachable. */
export interface PowerBiFailure {
  ok: false;
  status?: number;
  code: string;
  error: string;
  retryAfterSeconds?: number;
}

export type PowerBiAnswer =
  { ok: true; status: number; body: Record<string, unknown> } | PowerBiFailure;

export type PowerBiBytes =
  { ok: true; status: number; bytes: Uint8Array; contentType: string } | PowerBiFailure;

const REQUEST_TIMEOUT_MS = 30_000;
/** A query or an export may take Power BI longer than a listing does. */
export const LONG_REQUEST_TIMEOUT_MS = 120_000;

/** Power BI's own words from its error envelope, when it sent one. */
export function powerbiReason(body: unknown): { code: string; message: string } {
  const record = asRecord(body);
  const envelope = isRecord(record.error) ? record.error : record;
  const code = typeof envelope.code === 'string' ? envelope.code : '';
  let raw = typeof envelope.message === 'string' ? envelope.message.trim() : '';
  if (!raw) {
    // A failed query says why under pbi.error.details[].detail.value.
    const details = asRecord(envelope['pbi.error']).details;
    if (Array.isArray(details)) {
      raw = details
        .map((entry) => asRecord(asRecord(entry).detail).value)
        .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
        .join(' ');
    }
  }
  return { code, message: raw.length > 600 ? `${raw.slice(0, 600)}…` : raw };
}

/** What a person should read for a refused or failed call. */
export function describePowerBiStatus(status: number, reason: { code: string; message: string }) {
  const why = reason.message ? ` ${reason.message}` : '';
  if (status === 401) {
    return `Power BI refused the connection (401); reconnect Power BI on the Connectors page.${why}`;
  }
  if (status === 403) {
    return (
      'Power BI refused (403): either the connection lacks a Power BI permission this needs (or ' +
      'an admin has not consented to it), or your access to this item in Power BI does not ' +
      `allow it.${why}`
    );
  }
  if (status === 404) return `Not found (404), or not visible to you in Power BI.${why}`;
  if (status === 429) return 'Power BI is rate limiting (429); try again shortly.';
  return `Power BI answered ${status}.${why}`;
}

function retryAfterOf(headers: Headers): number {
  const raw = Number(headers.get('retry-after'));
  return Number.isFinite(raw) && raw > 0 ? Math.min(Math.round(raw), 300) : 30;
}

function unreachable(error: unknown, method: string, timeoutMs: number): PowerBiFailure {
  if (error instanceof PowerBiRefusal) return { ok: false, code: 'Refused', error: error.message };
  const timedOut = error instanceof Error && error.name === 'TimeoutError';
  return {
    ok: false,
    code: timedOut ? 'Timeout' : 'Unreachable',
    error: timedOut
      ? `Power BI did not answer within ${timeoutMs / 1000} seconds.`
      : `Could not reach Power BI (${method}).`,
  };
}

function refused(response: Response, text: string): PowerBiFailure {
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON: the status decides what the caller hears.
  }
  const reason = powerbiReason(parsed);
  return {
    ok: false,
    status: response.status,
    code: reason.code || `HTTP${response.status}`,
    error: describePowerBiStatus(response.status, reason),
    ...(response.status === 429 ? { retryAfterSeconds: retryAfterOf(response.headers) } : {}),
  };
}

function urlOf(base: string, pathAndQuery: string): string {
  return /^https?:\/\//.test(pathAndQuery) ? pathAndQuery : `${base}${pathAndQuery}`;
}

/** One Power BI call that answers JSON. `pathAndQuery` is relative to /v1.0/myorg. */
export async function powerbiRequest(
  fetcher: PowerBiFetch,
  base: string,
  method: 'GET' | 'POST',
  pathAndQuery: string,
  body?: unknown,
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<PowerBiAnswer> {
  let response: Response;
  try {
    response = await fetcher(urlOf(base, pathAndQuery), {
      method,
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return unreachable(error, method, timeoutMs);
  }
  const text = await response.text().catch(() => '');
  if (!response.ok) return refused(response, text);
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // An empty or unreadable 2xx body reads as {}.
  }
  return { ok: true, status: response.status, body: asRecord(parsed) };
}

/** Every record of a listing (`value`). */
export async function powerbiList(
  fetcher: PowerBiFetch,
  base: string,
  pathAndQuery: string
): Promise<{ ok: true; values: Record<string, unknown>[] } | PowerBiFailure> {
  const answer = await powerbiRequest(fetcher, base, 'GET', pathAndQuery);
  if (!answer.ok) return answer;
  const list = answer.body.value;
  return { ok: true, values: Array.isArray(list) ? list.filter(isRecord) : [] };
}

/**
 * One Power BI call that answers bytes (an exported file, an Arrow
 * stream), read whole. More than `maxBytes` is refused with `TooLarge`
 * rather than held in memory.
 */
export async function powerbiBytes(
  fetcher: PowerBiFetch,
  base: string,
  method: 'GET' | 'POST',
  pathAndQuery: string,
  options: { body?: unknown; accept: string; maxBytes: number; timeoutMs?: number }
): Promise<PowerBiBytes> {
  const timeoutMs = options.timeoutMs ?? LONG_REQUEST_TIMEOUT_MS;
  let response: Response;
  try {
    response = await fetcher(urlOf(base, pathAndQuery), {
      method,
      headers: {
        Accept: options.accept,
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return unreachable(error, method, timeoutMs);
  }
  if (!response.ok) return refused(response, await response.text().catch(() => ''));
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > options.maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return tooLarge(options.maxBytes);
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    return unreachable(error, method, timeoutMs);
  }
  if (bytes.length > options.maxBytes) return tooLarge(options.maxBytes);
  return {
    ok: true,
    status: response.status,
    bytes,
    contentType: response.headers.get('content-type') ?? '',
  };
}

function tooLarge(maxBytes: number): PowerBiFailure {
  return {
    ok: false,
    code: 'TooLarge',
    error: `Power BI's answer is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`,
  };
}
