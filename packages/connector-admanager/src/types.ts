/**
 * invariant: Renkei holds no authorization model of its own beyond the
 * named permissions below. An operator registers WHERE each ADManager Plus
 * server is (an org may run more than one: per domain, per site, or a
 * separate test instance), every person connects each one with their OWN
 * ADManager Plus authtoken, and ADManager Plus's own scope on that token
 * plus the technician's delegated rights decide what the account may do
 * on every call. What Renkei keeps is the person's LLM-exposure choice: a
 * narrowing of what the MCP tools may attempt with a credential the
 * person already holds, never a widening. See
 * docs/admanager-connector-design.md.
 */

import type { AdManagerPermission } from './permissions';
import { isRecord } from '@renkei/guards';

/** invariant: connection details only, no credentials. */
export interface AdManagerInstanceSummary {
  id: string;
  name: string;
  /** example: 'dev', 'prod', 'site-a'. Free text the tools show to tell instances apart. */
  environment: string;
  /** invariant: origin plus optional path prefix, no trailing slash; the REST API is at `${baseUrl}/api`. */
  baseUrl: string;
  /** security: off is an explicit operator decision. */
  tlsVerify: boolean;
  /** invariant: whether an internal CA is pinned; the PEM itself is not in the summary. */
  hasCustomCa: boolean;
  allowInsecureHttp: boolean;
  /**
   * why: the ADManager Plus template the reset-password tool applies to
   * force "must change password at next logon". An operator records it
   * because the template is defined in that server's own configuration and
   * the tools must use its exact name (see `readInstanceSettings`).
   *
   * invariant: null when none is configured, in which case the tool can
   * reset a password but never force a change.
   */
  resetPasswordTemplateName: string | null;
  enabled: boolean;
}

/**
 * why: reading is lenient (an unknown or malformed key is simply absent)
 * so an old row never poisons a read.
 */
export interface AdManagerInstanceSettings {
  resetPasswordTemplateName: string | null;
}

/** why: template names are what ADManager Plus shows in its own UI: short, plain text. */
export const MAX_TEMPLATE_NAME_LENGTH = 255;

export function isTemplateName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.trim() === value &&
    value.length <= MAX_TEMPLATE_NAME_LENGTH &&
    !/[\r\n\t]/.test(value)
  );
}

export function readInstanceSettings(settings: unknown): AdManagerInstanceSettings {
  const template = isRecord(settings) ? settings.resetPasswordTemplateName : undefined;
  return {
    resetPasswordTemplateName: isTemplateName(template) ? template : null,
  };
}

/** invariant: the credentials are stored separately. */
export interface InstanceConnection {
  /** invariant: the technician name the token belongs to; display only, no secret. */
  technicianName: string;
  /** invariant: what the LLM tools may attempt here (permissions.ts). */
  permissions: AdManagerPermission[];
}

/** invariant: environment labels are short, plain, and case-preserved. */
export const MAX_ENVIRONMENT_LENGTH = 40;

export function isEnvironmentLabel(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_ENVIRONMENT_LENGTH &&
    /^[A-Za-z0-9][A-Za-z0-9 _.-]*$/.test(value)
  );
}
