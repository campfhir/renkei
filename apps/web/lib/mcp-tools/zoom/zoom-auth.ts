/**
 * why: auth is injected, not resolved inline, for the same reasons as
 * webex/webex-auth.ts. No personal-token equivalent exists for Zoom either, so
 * the eventual sandbox implementation will still be `oauthZoomAuth`-shaped,
 * closing over a stored sandbox credential instead of a live per-request grant
 * lookup. `deniedZoomAuth` is the stand-in until that credential exists
 * (zoom.no-sandbox.test.ts).
 *
 * why: zoom_get_transcript and zoom_get_meeting_summary construct a
 * `ZoomClient` from @renkei/connector-zoom directly instead of going through
 * ZoomAuth.fetch(), because the client's own request layer (lane limiting, VTT
 * download) is what they want. They resolve the caller's grant via
 * `resolveZoomAccess` and hand the client the same `AuthedFetch` this module
 * sends its own calls through (index.ts).
 *
 * security: no token is read here (docs/delegate-key-design.md). The fetcher
 * comes from the delegate, which attaches the credential, refreshes it when due
 * and retries once on a 401.
 */

import { ZOOM } from '@renkei/provider-grants';
import { delegateGrants, grantFetch, type AuthedFetch } from '@renkei/delegate-client';
import { grantRefusalText, refusalTextOf } from '@/lib/grant-refusals';
import { logger, secure } from '@/lib/logger';
import { callerAttrs, type MCPToolContext } from '../common';
import { authFailure } from '../auth-support';

/** why: exported so index.ts's two ZoomClient-based tools can share it. */
export const ZOOM_API_BASE = 'https://api.zoom.us/v2';
const API = ZOOM_API_BASE;
const LABEL = 'Zoom';

export interface ZoomAccess {
  auth: AuthedFetch;
  email: string | null;
}

/**
 * invariant: resolved FRESH on every call; see WebEx's identical note in
 * webex/webex-auth.ts.
 *
 * why: exported for the summary collectors and for the two ZoomClient-based
 * tools in index.ts.
 */
export async function resolveZoomAccess(
  context: Pick<MCPToolContext, 'subject'>
): Promise<ZoomAccess | string> {
  if (!context.subject) return 'No signed-in subject on this MCP session.';
  const grant = { provider: ZOOM, subject: context.subject };
  const described = await delegateGrants().describe(grant);
  if (!described.ok) return grantRefusalText(described.err.type, LABEL);
  const email =
    typeof described.val.metadata.email === 'string' ? described.val.metadata.email : null;
  return { auth: grantFetch(grant), email };
}

export interface ZoomAuth {
  /** why: for log and error context, which mechanism actually made the call. */
  readonly kind: 'oauth' | 'denied';
  /**
   * security: the scope check wraps the call itself, at every call, as in every
   * other auth interface here. See JsmOpsAuth's fuller note.
   *
   * invariant: `path` is relative to https://api.zoom.us/v2.
   */
  fetch(requiredScopes: readonly string[], path: string, init?: RequestInit): Promise<Response>;
}

function truncateForLog(text: string): string {
  return text.length > 1300 ? `${text.slice(0, 1300)}… (${text.length} chars total)` : text;
}

export function oauthZoomAuth(context: MCPToolContext): ZoomAuth {
  // vendor: a classic-scope Marketplace app ignores the authorize request's
  // scope parameter and mints its full scope set.
  //
  // invariant: so context.zoomScopes already arrives as requested ∩ granted,
  // computed by the OAuth callback route, not here.
  const granted = context.zoomScopes;

  return {
    kind: 'oauth',
    async fetch(requiredScopes, path, init) {
      if (granted !== undefined) {
        const missing = requiredScopes.filter((scope) => !granted.includes(scope));
        if (missing.length > 0) {
          return authFailure(
            `This call needs ${missing.join(', ')}, which your Zoom grant does not carry. The ` +
              'org admin adds it to the Marketplace app, then you disconnect and reconnect Zoom.',
            403
          );
        }
      }

      const access = await resolveZoomAccess(context);
      if (typeof access === 'string') return authFailure(access, 400);

      const body = init?.body !== undefined ? init.body : undefined;
      const method = init?.method ?? 'GET';
      let response: Response;
      try {
        response = await access.auth(`${API}${path}`, {
          ...init,
          method,
          headers: {
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...init?.headers,
          },
        });
      } catch {
        logger.warn(
          "{caller}'s {method} {path} did not reach Zoom; the tool reported it as unreachable",
          {
            component: 'zoom/fetch',
            ...(await callerAttrs(context)),
            path,
            method,
          }
        );
        return authFailure('Could not reach api.zoom.us');
      }

      // why: the delegate refusing (grant gone, token unrefreshable, delegate
      // down) is not a Zoom answer; it comes back in the resolvers' words.
      const refused = refusalTextOf(response, LABEL);
      if (refused) return authFailure(refused, 400);

      if (!response.ok) {
        const responseBody = await response
          .clone()
          .text()
          .catch(() => '');
        logger.warn("Zoom answered {status} to {caller}'s {method} {path}", {
          component: 'zoom/fetch',
          ...(await callerAttrs(context)),
          path,
          method,
          status: response.status,
          requestBody: typeof body === 'string' ? secure(truncateForLog(body)) : undefined,
          responseBody: responseBody ? secure(truncateForLog(responseBody)) : undefined,
        });
      }
      return response;
    },
  };
}

/**
 * why: no Zoom sandbox exists to run `oauthZoomAuth` against for real. See
 * webex-auth.ts's `deniedWebexAuth` for the full reasoning, identical here.
 */
export function deniedZoomAuth(): ZoomAuth {
  return {
    kind: 'denied',
    async fetch() {
      return authFailure(
        'No Zoom test credential is configured for this connector yet — this call is always ' +
          'denied, on purpose, to prove the tools handle that instead of crashing.',
        401
      );
    },
  };
}
