/**
 * invariant: an organization adds one connector per Salesforce org it works
 * in (production, each sandbox), and each is self-contained: its own My
 * Domain (so its own host and token endpoint), its own External Client App
 * (consumer key here, secret under `clientSecret:<key>`), its own on/off
 * switch and capability ceiling, and each person connects each one
 * separately. Nothing is inherited from another org's connector: a
 * sandbox's app is a different app from production's. They are kept as a
 * list in one connector config's `settings.orgs`, read the same way by the
 * web app and the delegate.
 *
 * security: a token minted in one org travels to that org's host alone. A
 * grant is keyed `<orgId>/<userId>` (a sandbox keeps production's user ids)
 * and records which connector it belongs to.
 */

import { parseMyDomain } from './api';
import { policyFromSettings, validatePolicy, type DataPolicy } from './policy';

export interface SalesforceOrg {
  /** invariant: stable and unique among the connectors: what tools, grants and URLs name. */
  key: string;
  name: string;
  /** example: `https://<domain>.my.salesforce.com`. */
  myDomain: string;
  host: string;
  sandbox: boolean;
  enabled: boolean;
  clientId: string;
  /**
   * security: Renkei's capability ceiling for this connector. A person can
   * narrow it, never widen it.
   */
  scopes: string[];
  policy: DataPolicy;
  /**
   * security: the tools are one set that takes an `org`. A call naming this
   * org with one of these is refused where the call resolves its org,
   * whatever the connection allows.
   */
  disabledTools: string[];
}

/**
 * why: a change's confirm step goes with its preview. With the preview off,
 * a card drawn before it was switched off confirms nothing.
 */
export function toolOffFor(org: Pick<SalesforceOrg, 'disabledTools'>, tool: string): boolean {
  if (org.disabledTools.includes(tool)) return true;
  const confirm = '_confirm';
  return (
    tool.endsWith(confirm) &&
    org.disabledTools.includes(`${tool.slice(0, -confirm.length)}_preview`)
  );
}

export const MAX_ORGS = 20;

/**
 * why: built in one pass rather than with /^-+|-+$/, which backtracks on a
 * long run of dashes.
 */
export function orgKeyOf(name: string): string {
  let key = '';
  let pendingDash = false;
  for (const ch of name.toLowerCase()) {
    if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) {
      const next = pendingDash && key ? `-${ch}` : ch;
      // invariant: at most 40 characters, and never ending in a dash.
      if (key.length + next.length > 40) break;
      key += next;
      pendingDash = false;
    } else {
      pendingDash = true;
    }
  }
  return key || 'org';
}

export function orgSecretName(key: string): string {
  return `clientSecret:${key}`;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value } : {};
}

function stringList(value: unknown): string[] {
  if (typeof value === 'string') return value.split(/\s+/).filter(Boolean);
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

export function orgsFromSettings(settings: unknown): SalesforceOrg[] {
  const listed = record(settings).orgs;
  const orgs: SalesforceOrg[] = [];
  for (const entry of Array.isArray(listed) ? listed : []) {
    const org = record(entry);
    const domain = parseMyDomain(typeof org.myDomain === 'string' ? org.myDomain : '');
    const key = typeof org.key === 'string' ? org.key : '';
    const clientId = typeof org.clientId === 'string' ? org.clientId : '';
    if (!domain.ok || !key || !clientId) continue;
    if (orgs.some((o) => o.key === key || o.host === domain.host)) continue;
    orgs.push({
      key,
      name: typeof org.name === 'string' && org.name ? org.name : key,
      myDomain: domain.origin,
      host: domain.host,
      sandbox: org.sandbox === true,
      enabled: org.enabled !== false,
      clientId,
      scopes: stringList(org.scopes),
      policy: policyFromSettings(org),
      disabledTools: Array.isArray(org.disabledTools) ? stringList(org.disabledTools) : [],
    });
  }
  return orgs;
}

export function orgForInstance(
  orgs: readonly SalesforceOrg[],
  instanceUrl: string
): SalesforceOrg | null {
  const parsed = parseMyDomain(instanceUrl);
  if (!parsed.ok) return null;
  return orgs.find((org) => org.host === parsed.host) ?? null;
}

export function findOrg(orgs: readonly SalesforceOrg[], ref: string): SalesforceOrg | null {
  const wanted = ref.trim().toLowerCase();
  return orgs.find((org) => org.key === wanted || org.name.toLowerCase() === wanted) ?? null;
}

/** why: an existing connector keeps its key, so renaming keeps everyone's connections. */
export function validateOrg(
  input: unknown,
  others: readonly SalesforceOrg[],
  existingKey?: string
): { ok: true; org: SalesforceOrg } | { ok: false; error: string } {
  const entry = record(input);
  const name = typeof entry.name === 'string' ? entry.name.trim() : '';
  if (!name) return { ok: false, error: 'Name this Salesforce connector (Production, UAT…).' };
  if (name.length > 60) return { ok: false, error: 'Keep the name under 60 characters.' };
  const domain = parseMyDomain(typeof entry.myDomain === 'string' ? entry.myDomain : '');
  if (!domain.ok) {
    return {
      ok: false,
      error:
        'The My Domain must be the org’s own (…my.salesforce.com), not login.salesforce.com or test.salesforce.com.',
    };
  }
  const clientId = typeof entry.clientId === 'string' ? entry.clientId.trim() : '';
  if (!clientId) return { ok: false, error: 'The consumer key is required.' };
  const rest = others.filter((org) => org.key !== existingKey);
  if (!existingKey && rest.length >= MAX_ORGS) {
    return { ok: false, error: `At most ${MAX_ORGS} Salesforce connectors.` };
  }
  let key = existingKey ?? orgKeyOf(name);
  if (!existingKey) {
    for (let n = 2; rest.some((org) => org.key === key); n += 1) key = `${orgKeyOf(name)}-${n}`;
  }
  if (rest.some((org) => org.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: `Another Salesforce connector is already named ${name}.` };
  }
  const clash = rest.find((org) => org.host === domain.host);
  if (clash) return { ok: false, error: `${domain.host} is already the ${clash.name} connector.` };
  const policy = validatePolicy(entry);
  if (!policy.ok) return policy;
  return {
    ok: true,
    org: {
      key,
      name,
      myDomain: domain.origin,
      host: domain.host,
      sandbox: entry.sandbox === true,
      enabled: entry.enabled !== false,
      clientId,
      scopes: stringList(entry.scopes),
      policy: policy.policy,
      disabledTools: Array.isArray(entry.disabledTools)
        ? [...new Set(stringList(entry.disabledTools))]
        : [],
    },
  };
}
