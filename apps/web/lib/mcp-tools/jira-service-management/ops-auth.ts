/**
 * vendor: the Ops API's OAuth gateway (`/ex/jira/{cloudId}/jsm/ops/...`)
 * accepts only a Bearer token, while a personal API token only works against
 * the other base (`/jsm/ops/api/{cloudId}/...`).
 *
 * why: how jsm_ops_* tools reach the Ops API is injected, not branched on.
 * Proving the rotation-id fix against a real sandbox (ops.integration.test.ts)
 * needs a personal API token, since a test script cannot complete an
 * interactive 3LO consent flow. While ops.ts hardcoded the OAuth base, the test
 * had to mock ../common and rewrite URLs around the tool code. With JsmOpsAuth,
 * production uses `oauthJsmOpsAuth` and `*.integration.test.ts` uses
 * `patJsmOpsAuth` (../test-support/atlassian-sandbox.ts), through the same tool
 * code in ops.ts.
 */

import { ATLASSIAN_GATEWAY } from '@renkei/connector-atlassian';
import { jiraFetch } from '../common';
import type { MCPToolContext } from '../common';
import { authFailure } from '../auth-support';

export interface JsmOpsAuth {
  /** why: log and error context say which mechanism made the call. */
  readonly kind: 'oauth' | 'pat';
  /**
   * why: the scope check wraps the network call here, so a handler cannot
   * forget it. capability-gate.ts's withScopeGate decides at registration
   * whether a tool is offered at all; this decides at call time whether the
   * credential making this call still carries what it needs. A caller that
   * builds its own McpServer stub and never wraps it in withScopeGate (every
   * test of this module does) gets no scope enforcement otherwise.
   *
   * invariant: `path` is relative to the auth's own base
   * (`/schedules?expand=rotation`), never a full URL. Which base it resolves
   * against is what differs between implementations, so a handler that built
   * the full URL would be back to hardcoding one mechanism.
   *
   * invariant: a missing scope, or any other local reason the call cannot be
   * made (no cloud id on this connection, an unresolved grant), comes back as a
   * synthetic Response via authFailure(), not a thrown error. Every call site's
   * `if (!response.ok) return errText(await describeOpsFailure(response))`
   * handles it with no special case. Every XAuth interface in this codebase
   * shares that shape; see ../auth-support.ts.
   */
  fetch(requiredScopes: readonly string[], path: string, init?: RequestInit): Promise<Response>;
}

/**
 * invariant: production's only implementation, through the gateway every other
 * 3LO call in this codebase uses.
 */
export function oauthJsmOpsAuth(context: MCPToolContext): JsmOpsAuth {
  const base = context.cloudId
    ? `${ATLASSIAN_GATEWAY}/jira/${context.cloudId}/jsm/ops/api/v1`
    : null;
  // invariant: undefined is a grant recorded before scopes were, which
  // registers (and therefore must run) every tool; see withScopeGate. null here
  // means the same: skip the check rather than deny a caller with nothing
  // recorded to check against.
  const granted = context.grantedScopes === undefined ? null : new Set(context.grantedScopes);

  return {
    kind: 'oauth',
    async fetch(requiredScopes, path, init) {
      if (!base) return authFailure('No Atlassian cloud id on this connection.');
      if (!context.jiraAuth) {
        return authFailure(
          'Jira Service Management is not connected. Connect it on the Connectors page.',
          401
        );
      }
      if (granted) {
        const missing = requiredScopes.filter((scope) => !granted.has(scope));
        if (missing.length > 0) {
          return authFailure(
            `This call needs ${missing.join(', ')}, which your Atlassian grant does not carry. ` +
              'An org admin adds the missing scope(s) to the Jira Service Management Atlassian ' +
              'app in connector setup, then you reconnect.',
            403
          );
        }
      }
      return jiraFetch(`${base}${path}`, context.jiraAuth, init);
    },
  };
}

/**
 * invariant: granular marker scopes, one per capability bundle in
 * lib/atlassian-scopes.ts. Bundles travel whole, so a bundle's presence is
 * provable from any one of its scopes.
 *
 * why: exported so index.ts's registration gate and this module's call-time
 * gate check the identical set. Two copies of this mapping is how the two would
 * come to disagree about what a tool needs.
 */
export const OPS_ALERT_READ = 'read:ops-alert:jira-service-management';
export const OPS_ALERT_WRITE = 'write:ops-alert:jira-service-management';
export const OPS_CONFIG_READ = 'read:ops-config:jira-service-management';
export const OPS_CONFIG_WRITE = 'write:ops-config:jira-service-management';
export const OPS_CONFIG_DELETE = 'delete:ops-config:jira-service-management';

/**
 * invariant: the ops module spans three scope families: alerts, config, and
 * config deletion. They are resolved by tool name, so the module's naming has
 * to stay honest.
 */
export function opsScopes(toolName: string, readOnly: boolean): string[] {
  // vendor: the spec puts every /maintenances endpoint under ops-config, not
  // ops-alert, though maintenance windows silence alerts and their tool names
  // say so.
  //
  // why: checked before the substring match so "alert" in a maintenance tool's
  // name does not route it to the wrong family and have every call fail a scope
  // it was never going to need.
  if (toolName.includes('maintenance')) {
    return readOnly ? [OPS_CONFIG_READ] : [OPS_CONFIG_READ, OPS_CONFIG_WRITE];
  }
  if (toolName.includes('alert')) {
    return readOnly ? [OPS_ALERT_READ] : [OPS_ALERT_READ, OPS_ALERT_WRITE];
  }
  if (toolName === 'jsm_ops_delete_override') return [OPS_CONFIG_READ, OPS_CONFIG_DELETE];
  return readOnly ? [OPS_CONFIG_READ] : [OPS_CONFIG_READ, OPS_CONFIG_WRITE];
}
