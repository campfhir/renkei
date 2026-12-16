/**
 * why: injected, not resolved inline, the ConfluenceAuth shape
 * (../confluence/confluence-auth.ts): jiraAdminGet (client.ts) takes an
 * `access` separate from resolving one, so resolving is the only thing that
 * needs to be swappable.
 *
 * invariant: scope enforcement stays at registration, via jiraAdminScopeFor
 * and withScopeGate in index.ts.
 */

import { resolveJiraAdminAccess, type JiraAdminAccess } from './client';
import type { MCPToolContext } from '../common';

export interface JiraAdminAuth {
  /** why: for log and error context, which mechanism made the call. */
  readonly kind: 'oauth' | 'pat';
  /** invariant: a string is a human-readable reason there is no credential. */
  resolve(): Promise<JiraAdminAccess | string>;
}

export function oauthJiraAdminAuth(context: MCPToolContext): JiraAdminAuth {
  return {
    kind: 'oauth',
    resolve: () => resolveJiraAdminAccess(context),
  };
}
