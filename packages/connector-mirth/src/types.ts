/**
 * security: Renkei holds no authorization model of its own for Mirth Connect
 * (NextGen Connect 4.5.2, the last open-source release). An operator registers
 * where each server is, every person connects each one with their own Mirth
 * username and password, and the Mirth server's user roles and channel
 * permissions decide what that account may see or do on every call.
 *
 * invariant: what Renkei keeps is the person's LLM-exposure choice
 * (`ToolAccess` plus destructive consent): a narrowing of what the MCP tools
 * may attempt with credentials the person already holds, never a widening.
 */

import type { MirthPermission } from './permissions';

/** invariant: connection details only, no credentials. */
export interface MirthInstanceSummary {
  id: string;
  name: string;
  /**
   * invariant: a free-text label ('dev', 'prod', 'site-a') the tools show to
   * tell instances apart.
   */
  environment: string;
  /**
   * invariant: origin plus optional path prefix, no trailing slash; the REST
   * API is at `${baseUrl}/api`.
   */
  baseUrl: string;
  /** invariant: off only by an operator's explicit decision. */
  tlsVerify: boolean;
  /** invariant: the PEM itself is not in the summary. */
  hasCustomCa: boolean;
  allowInsecureHttp: boolean;
  enabled: boolean;
}

export interface InstanceConnection {
  /** invariant: display only, never a secret. */
  username: string;
  /** invariant: what the LLM tools may attempt here; see permissions.ts. */
  permissions: MirthPermission[];
}

export const MAX_ENVIRONMENT_LENGTH = 40;

export function isEnvironmentLabel(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_ENVIRONMENT_LENGTH &&
    /^[A-Za-z0-9][A-Za-z0-9 _.-]*$/.test(value)
  );
}
