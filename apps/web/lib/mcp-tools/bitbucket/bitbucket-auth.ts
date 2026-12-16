/**
 * invariant: one mapping (./scopes.ts), two enforcement points that cannot
 * drift apart. fetch(requiredScopes, path, init) checks the scopes at call
 * time, and withScopeGate gates registration.
 *
 * invariant: unlike JSM's jiraFetch, the Response here is the provider's real
 * answer, ok or not. A non-2xx status can be Bitbucket's own (rendered by
 * describeBitbucketFailure) or this module's local denial (authFailure). Both
 * carry a {message} body, so one render path serves both.
 */

import { authFailure } from '../auth-support';
import { resolveBitbucketAccess, bitbucketRequest } from './client';
import type { MCPToolContext } from '../common';

export interface BitbucketAuth {
  /** why: for log and error context, which mechanism made the call. */
  readonly kind: 'oauth' | 'pat';
  fetch(
    requiredScopes: readonly string[],
    pathAndQuery: string,
    init?: {
      method?: string;
      json?: unknown;
      form?: URLSearchParams;
      accept?: string;
      /** security: the body carries a variable's value, so a failure is logged without it. */
      withholdBody?: boolean;
    }
  ): Promise<Response>;
}

/** invariant: production's only implementation. */
export function oauthBitbucketAuth(context: MCPToolContext): BitbucketAuth {
  const granted = context.bitbucketScopes === undefined ? null : new Set(context.bitbucketScopes);
  return {
    kind: 'oauth',
    async fetch(requiredScopes, pathAndQuery, init) {
      if (granted) {
        const missing = requiredScopes.filter((scope) => !granted.has(scope));
        if (missing.length > 0) {
          return authFailure(
            `This call needs ${missing.join(', ')}, which this connection does not carry. ` +
              `Reconnect Bitbucket with that capability enabled (the OAuth consumer on ` +
              `bitbucket.org must carry it too).`,
            403
          );
        }
      }
      const access = await resolveBitbucketAccess(context);
      if (typeof access === 'string') return authFailure(access, 401);
      const result = await bitbucketRequest(
        { subject: context.subject },
        access,
        pathAndQuery,
        init
      );
      if (!result.ok) return authFailure(result.error, 502);
      return result.response;
    },
  };
}
