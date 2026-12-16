/**
 * why: injected, not resolved inline. The same narrow shape as GraphAuth (see
 * graph/graph-auth.ts), for the same reason:
 * confluenceGet/confluencePost/confluencePut/confluenceDelete/confluenceUpload
 * (client.ts) already take an `access: ConfluenceAccess` parameter separate
 * from resolving one, so the only thing that needs to become swappable is
 * resolveConfluenceAccess itself. Unlike Ops/WebEx/Zoom, there is no
 * fetch(requiredScopes, path, init) to wrap here: scope enforcement for
 * Confluence stays at registration only, via confluenceScopeFor +
 * withScopeGate in index.ts.
 *
 * vendor: Confluence DOES have a real sandbox (unlike WebEx/Zoom/Graph). A
 * personal Atlassian API token authenticates cleanly via Basic auth against
 * both the bare `/wiki/api/v2/...` path and the
 * `api.atlassian.com/ex/confluence/{cloudId}/wiki/...` gateway path (verified
 * directly against the sandbox; no Ops-style gateway-vs-bare-base trap here).
 * See ../test-support/atlassian-sandbox.ts for the PAT implementation.
 */

import { resolveConfluenceAccess, type ConfluenceAccess } from './client';
import type { MCPToolContext } from '../common';

export interface ConfluenceAuth {
  /** why: for log/error context: which mechanism actually made the call. */
  readonly kind: 'oauth' | 'pat';
  /**
   * invariant: a refusal is a human-readable denial string, not a thrown
   * error, the same ConfluenceAccess | string union resolveConfluenceAccess
   * returns, so every call site keeps its `if (typeof access === 'string')
   * return errText(access)`.
   */
  resolve(): Promise<ConfluenceAccess | string>;
}

export function oauthConfluenceAuth(context: MCPToolContext): ConfluenceAuth {
  return {
    kind: 'oauth',
    resolve: () => resolveConfluenceAccess(context),
  };
}
