/**
 * why: a code space is cloned with the person's grant (`repository`), pushed
 * with it (`repository:write`) and opens its pull requests with it
 * (`pullrequest:write`); a connection missing any of these makes a space that
 * stalls at the first step needing it. So the Code page says what to connect
 * before it offers "New code space", the new-space page sends the person back
 * until then, and the create route refuses.
 *
 * vendor: both Bitbucket's OAuth consumer and Renkei's GitHub App fix their
 * real permissions on the app/consumer registration rather than on the
 * authorize call, and Bitbucket has been observed reporting granted scopes in
 * a vocabulary that shares no string with the classic names stored in
 * requested_scopes (`read:repository:bitbucket-legacy`, …).
 *
 * why: so the scopes a connection carries are read with the tool registry's
 * own rule (mcp-tools/narrowed-scopes.ts), not a copy of it: requested ∩
 * granted when granted is recognized, requested alone otherwise. A plain
 * intersection against that list is empty, which once told a fully connected
 * person that their connection carried none of the three checkboxes they had
 * just approved.
 *
 * invariant: both hosts use the same three capability ids (see
 * github-scopes.ts's header), which is what lets this module stay one set of
 * pure functions parametrized by provider rather than a second copy of them.
 */

import { getDataStore } from '@renkei/db';
import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { ATLASSIAN_BITBUCKET_SCOPE_OPTIONS } from '@/lib/atlassian-scopes';
import { GITHUB_SCOPE_OPTIONS } from '@/lib/github-scopes';
import type { ScopeOption } from '@/lib/scope-catalog';
import { narrowedScopes } from '@/lib/mcp-tools/narrowed-scopes';

/** invariant: in the order a code space stands on them: clone, push, pull request. */
export const CODE_SPACE_SCOPES: readonly string[] = [
  'repository',
  'repository:write',
  'pullrequest:write',
];

export interface CodeSpaceAccess {
  connected: boolean;
  /** invariant: of CODE_SPACE_SCOPES, what the connection does not carry. */
  missingScopes: string[];
  /**
   * invariant: the Connectors page's checkbox labels that would supply the
   * missing scopes: what to tell the person to enable, in the page's own
   * words.
   */
  missingOptions: string[];
  /** invariant: connected, with nothing missing. */
  ok: boolean;
}

interface GrantScopes {
  requested_scopes: string[];
  granted_scopes: string[] | null;
}

function catalogFor(provider: string): { label: string; options: ScopeOption[] } {
  return provider === GITHUB
    ? { label: 'GitHub', options: GITHUB_SCOPE_OPTIONS }
    : { label: 'Bitbucket', options: ATLASSIAN_BITBUCKET_SCOPE_OPTIONS };
}

export function grantScopesOf(row: GrantScopes): string[] {
  return narrowedScopes(row.requested_scopes, row.granted_scopes);
}

/** invariant: in catalog order, once each. */
export function scopeOptionLabels(
  scopes: readonly string[],
  provider: string = ATLASSIAN_BITBUCKET
): string[] {
  const wanted = new Set(scopes);
  return catalogFor(provider)
    .options.filter((option) => option.scopes.some((scope) => wanted.has(scope)))
    .map((option) => option.label);
}

/** why: pure, for the page and the route alike. */
export function codeSpaceAccessOf(
  row: GrantScopes | undefined,
  provider: string = ATLASSIAN_BITBUCKET
): CodeSpaceAccess {
  if (!row) {
    return {
      connected: false,
      missingScopes: [...CODE_SPACE_SCOPES],
      missingOptions: scopeOptionLabels(CODE_SPACE_SCOPES, provider),
      ok: false,
    };
  }
  const carried = new Set(grantScopesOf(row));
  const missingScopes = CODE_SPACE_SCOPES.filter((scope) => !carried.has(scope));
  return {
    connected: true,
    missingScopes,
    missingOptions: scopeOptionLabels(missingScopes, provider),
    ok: missingScopes.length === 0,
  };
}

/**
 * invariant: null when the person has not connected the host.
 *
 * why: for a page that stands on scopes beyond CODE_SPACE_SCOPES (a space's
 * Pipelines setup) and wants to say, in the Connectors page's words, what is
 * missing.
 */
export async function grantScopes(
  subject: string,
  provider: string = ATLASSIAN_BITBUCKET
): Promise<string[] | null> {
  const row = await grantScopeRow(subject, provider);
  return row ? grantScopesOf(row) : null;
}

async function grantScopeRow(subject: string, provider: string): Promise<GrantScopes | undefined> {
  const row = await getDataStore().codeSpaces.providerGrantScopes(subject, provider);
  return row
    ? { requested_scopes: row.requestedScopes, granted_scopes: row.grantedScopes }
    : undefined;
}

export async function codeSpaceAccess(
  subject: string,
  provider: string = ATLASSIAN_BITBUCKET
): Promise<CodeSpaceAccess> {
  return codeSpaceAccessOf(await grantScopeRow(subject, provider), provider);
}

export async function codeSpaceProviderAccess(
  subject: string
): Promise<Record<string, CodeSpaceAccess>> {
  const [bitbucket, github] = await Promise.all([
    codeSpaceAccess(subject, ATLASSIAN_BITBUCKET),
    codeSpaceAccess(subject, GITHUB),
  ]);
  return { [ATLASSIAN_BITBUCKET]: bitbucket, [GITHUB]: github };
}

/**
 * invariant: any code host counts, Bitbucket or GitHub, whatever its scopes.
 *
 * why: deployments stand on this: their notifications, their settings and the
 * tools that read them are only for someone who has one.
 */
export async function hasCodeHost(subject: string): Promise<boolean> {
  const [bitbucket, github] = await Promise.all([
    grantScopeRow(subject, ATLASSIAN_BITBUCKET),
    grantScopeRow(subject, GITHUB),
  ]);
  return bitbucket !== undefined || github !== undefined;
}

export function codeSpaceAccessMessage(
  access: CodeSpaceAccess,
  provider: string = ATLASSIAN_BITBUCKET
): string | null {
  if (access.ok) return null;
  const label = catalogFor(provider).label;
  const list = joinNames(access.missingOptions);
  return access.connected
    ? `Your ${label} connection does not carry ${list}. Reconnect ${label} on the Connectors page with ${access.missingOptions.length === 1 ? 'that' : 'those'} enabled to make code spaces.`
    : `Connect ${label} on the Connectors page, with ${list} enabled, to make code spaces.`;
}

function joinNames(names: string[]): string {
  const quoted = names.map((name) => `“${name}”`);
  if (quoted.length <= 1) return quoted.join('');
  return `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`;
}

/**
 * invariant: the host a project's pipeline routes and tools are for:
 * Bitbucket's Pipelines, or GitHub's Actions.
 */
export type PipelinesHost = typeof ATLASSIAN_BITBUCKET | typeof GITHUB;

/**
 * invariant: null when the connection carries the scope; else what it lacks,
 * said as the Connectors page says it.
 */
export function missingScope(
  scopes: string[] | null,
  scope: string,
  host: PipelinesHost = ATLASSIAN_BITBUCKET
): string | null {
  const name = host === GITHUB ? 'GitHub' : 'Bitbucket';
  if (!scopes) return `Connect ${name} on the Connectors page first.`;
  if (scopes.includes(scope)) return null;
  const labels = scopeOptionLabels([scope], host);
  return `Your ${name} connection does not carry “${labels[0] ?? scope}”. Reconnect ${name} on the Connectors page with it enabled.`;
}
