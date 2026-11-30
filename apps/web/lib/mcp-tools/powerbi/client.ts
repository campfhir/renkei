/**
 * Power BI access for the powerbi_ tools, over the caller's own delegated
 * grant on the Power BI app registration — the FOURTH Entra app
 * (lib/powerbi-app.ts), on its own grant provider (POWERBI), so nothing
 * here reads the Microsoft 365, Entra Developer or Fabric grants.
 *
 * The fabric/client.ts pattern: access is resolved fresh on every call,
 * never captured in a handler closure, and no token is read here — the
 * delegate holds the grant and hands back a fetch that authenticates,
 * refreshes and retries once on a 401. The Power BI calls themselves are
 * @renkei/connector-powerbi's; this module adds who is calling, logging,
 * and the shaping helpers.
 */

import { POWERBI } from '@renkei/provider-grants';
import { delegateGrants } from '@renkei/delegate-client';
import {
  powerbiApiBase,
  powerbiGrantFetcher,
  powerbiList,
  powerbiRequest,
  type PowerBiAnswer,
  type PowerBiFailure,
  type PowerBiFetch,
} from '@renkei/connector-powerbi';
import { grantRefusalText } from '@/lib/grant-refusals';
import { logger } from '@/lib/logger';
import { callerAttrs, type CallerContext } from '../common';

const LABEL = 'Power BI';

export interface PowerBiAccess {
  /** Power BI calls as the person; the delegate supplies the credential. */
  fetcher: PowerBiFetch;
  /** The API root (Power BI's own, or the browser suite's stand-in). */
  base: string;
  /** The Microsoft account whose grant this rides on (its oid). */
  accountId: string;
  /** The person's user principal name, for "connected as". */
  upn: string;
}

/** What the request wrapper needs of its caller — an MCPToolContext satisfies it. */
export interface PowerBiCallContext extends CallerContext {
  subject?: string;
  origin?: string;
}

/** The caller's Power BI grant as a fetcher; a string is why there is none. */
export async function resolvePowerBiAccess(
  context: PowerBiCallContext
): Promise<PowerBiAccess | string> {
  if (!context.subject) return 'No signed-in identity on this request.';
  const described = await delegateGrants().describe({
    provider: POWERBI,
    subject: context.subject,
  });
  if (!described.ok) {
    return described.err.type === 'NO_GRANT'
      ? 'Power BI is not connected. Connect it on the Connectors page (it is separate from ' +
          'Microsoft 365 and Microsoft Fabric), then try again.'
      : grantRefusalText(described.err.type, LABEL);
  }
  const { metadata } = described.val;
  return {
    fetcher: powerbiGrantFetcher(context.subject, (tag) => grantRefusalText(tag, LABEL)),
    base: powerbiApiBase(),
    accountId: described.val.accountId,
    upn: typeof metadata.upn === 'string' ? metadata.upn : '',
  };
}

/** A log line for a call Power BI (or Renkei) refused; the tool reports it to the person. */
export async function logRefusal(
  context: PowerBiCallContext,
  what: string,
  failure: PowerBiFailure
): Promise<void> {
  logger.warn("Power BI refused {caller}'s {what} ({code}); the tool reported it: {error}", {
    component: 'powerbi/fetch',
    ...(await callerAttrs(context)),
    what,
    status: failure.status,
    code: failure.code,
    error: failure.error,
  });
}

/** One Power BI call that answers JSON, logged when it is refused. */
export async function powerbiCall(
  context: PowerBiCallContext,
  access: PowerBiAccess,
  path: string
): Promise<PowerBiAnswer> {
  const answer = await powerbiRequest(access.fetcher, access.base, 'GET', path);
  if (!answer.ok) await logRefusal(context, `GET ${path}`, answer);
  return answer;
}

/** Every record of a listing, logged when it is refused. */
export async function powerbiListing(
  context: PowerBiCallContext,
  access: PowerBiAccess,
  path: string
) {
  const listed = await powerbiList(access.fetcher, access.base, path);
  if (!listed.ok) await logRefusal(context, `listing of ${path}`, listed);
  return listed;
}

// ——— shaping ———

export function textResult(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}

export function errText(text: string) {
  return { content: [{ type: 'text' as const, text }], isError: true as const };
}

export function str(value: unknown): string {
  if (typeof value === 'string') return value;
  return typeof value === 'number' ? String(value) : '';
}

export const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isGuid = (value: string): boolean => GUID.test(value.trim());
