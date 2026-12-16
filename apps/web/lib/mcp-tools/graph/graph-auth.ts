/**
 * why: this interface is narrower than JsmOpsAuth/WebexAuth/ZoomAuth on
 * purpose. The Graph verbs in client.ts already take the grant's AuthedFetch
 * as a parameter, separate from resolving one, so only resolveGraphAccess
 * needed to become swappable. Forcing the verbs through one
 * fetch(scopes, path, init), the other connectors' shape, would mean
 * rebuilding typed conveniences (an auto-serialized json body, raw-byte
 * uploads with their own content type) as raw RequestInit at each of the ~30
 * call sites, for no gain.
 *
 * why: resolve() takes no requiredScopes. OneDrive's scope model is not
 * keyed by tool (onedrive/scopes.ts): the same onedrive_rename_document needs
 * Files.ReadWrite for the caller's own file and Files.ReadWrite.All for one
 * shared with them, known only once the item is looked up, after resolve()
 * returned. A call-time check keyed by tool name would be wrong, so scope
 * enforcement for Graph stays at registration.
 *
 * vendor: Graph is delegated OAuth only, with no personal token, so
 * `deniedGraphAuth` stands in until a sandbox credential exists.
 */

import {
  resolveGraphAccess,
  resolveOrganizationGraphAccess,
  type GraphAccess,
  type GraphCallContext,
} from './client';

export interface GraphAuth {
  /** why: for log and error context, which mechanism made the call. */
  readonly kind: 'oauth' | 'denied';
  /**
   * why: a denial is a human-readable string, not a thrown error or a
   * synthetic Response, the union resolveGraphAccess always returned, so every
   * call site's `if (typeof access === 'string') return errText(access)`
   * stays as it was.
   */
  resolve(): Promise<GraphAccess | string>;
}

export function oauthGraphAuth(context: GraphCallContext): GraphAuth {
  return {
    kind: 'oauth',
    resolve: () => resolveGraphAccess(context),
  };
}

/**
 * invariant: `accountId` is the service account's id. SharePoint's tools
 * alone go out on the organization's Microsoft sign-in, for a caller with no
 * SharePoint of their own (registry.ts).
 */
export function organizationGraphAuth(context: GraphCallContext, accountId: string): GraphAuth {
  return {
    kind: 'oauth',
    resolve: () => resolveOrganizationGraphAccess(context, accountId),
  };
}

/**
 * why: stands in where no Microsoft sandbox exists to run `oauthGraphAuth`
 * against for real; webex-auth.ts's `deniedWebexAuth` has the reasoning.
 *
 * vendor: Graph has no personal token at all (delegated OAuth only, via
 * MSAL), so there is no PAT escape hatch the way Jira's Ops API had one.
 */
export function deniedGraphAuth(): GraphAuth {
  return {
    kind: 'denied',
    resolve: async () =>
      'No Microsoft test credential is configured for this connector yet — this call is always ' +
      'denied, on purpose, to prove the tools handle that instead of crashing.',
  };
}
