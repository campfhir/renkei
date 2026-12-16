/**
 * why: how the jsm_ tools (classic JSM: service desks, requests, customers;
 * not jsm_ops_*, see ops-auth.ts) reach Jira is injected, not read off
 * `context.jiraAuth`/`context.apiBaseUrl` inline. It has the full shape of
 * JsmOpsAuth/WebexAuth/ZoomAuth: fetch(requiredScopes, path, init) wraps the
 * scope check around the real call, because `jiraFetch` (../common.ts)
 * already combined "use the caller's credential" and "make the call" into
 * one function.
 *
 * invariant: `jiraFetch` throws JiraApiError on any non-2xx response, so a
 * `Response` this interface hands back with `.ok === false` is always this
 * module's own `authFailure()`, never a real Atlassian answer. Every call
 * site's `if (!response.ok)` check exists to catch that local denial; a real
 * API failure still surfaces by throwing.
 */

import { authFailure } from '../auth-support';
import { jiraFetch } from '../common';
import type { MCPToolContext } from '../common';

export interface JsmAuth {
  /** why: for log and error context, which mechanism made the call. */
  readonly kind: 'oauth' | 'pat';
  fetch(requiredScopes: readonly string[], path: string, init?: RequestInit): Promise<Response>;
}

export function oauthJsmAuth(context: MCPToolContext): JsmAuth {
  const granted = context.grantedScopes === undefined ? null : new Set(context.grantedScopes);
  return {
    kind: 'oauth',
    async fetch(requiredScopes, path, init) {
      if (granted) {
        const missing = requiredScopes.filter((scope) => !granted.has(scope));
        if (missing.length > 0) {
          return authFailure(
            `This call needs ${missing.join(', ')}, which this connection's grant does not carry. Reconnect Jira Service Management with that scope enabled.`,
            403
          );
        }
      }
      if (!context.jiraAuth) {
        return authFailure(
          'Jira Service Management is not connected. Connect it on the Connectors page.',
          401
        );
      }
      return jiraFetch(`${context.apiBaseUrl}${path}`, context.jiraAuth, init);
    },
  };
}

/** invariant: every non-ok Response `fetch()` can return is a local denial (see the header comment). */
export async function describeJsmAuthFailure(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  const message =
    typeof body === 'object' && body !== null
      ? // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
        (body as Record<string, unknown>).message
      : undefined;
  return typeof message === 'string' && message ? message : `JSM API answered ${response.status}`;
}

// invariant: granular marker scopes, one per capability bundle in
// lib/atlassian-scopes.ts. Bundles travel whole, so a bundle's presence is
// provable from any one of its scopes.
//
// why: these live here (as opsScopes lives beside ops.ts) so the same
// functions gate registration (via withScopeGate in index.ts) and enforce at
// call time (via JsmAuth.fetch here): one mapping, not two that could drift
// apart.
const SD_READ = 'read:request:jira-service-management';
const SD_WRITE = 'write:request:jira-service-management';
const CUSTOMER_READ = 'read:customer:jira-service-management';
const CUSTOMER_WRITE = 'write:customer:jira-service-management';

export function serviceDeskScopes(_toolName: string, readOnly: boolean): string[] {
  return readOnly ? [SD_READ] : [SD_READ, SD_WRITE];
}

export function customerScopes(_toolName: string, readOnly: boolean): string[] {
  return readOnly ? [CUSTOMER_READ] : [CUSTOMER_READ, CUSTOMER_WRITE];
}
