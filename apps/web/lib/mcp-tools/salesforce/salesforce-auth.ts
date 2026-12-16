/**
 * why: injected, not resolved inline. sfRequest takes an `access` separate
 * from resolving one, so resolving is the only thing that needs to be
 * swappable. Capability enforcement stays at registration, via
 * salesforceScopeFor + withScopeGate in index.ts.
 */

import {
  resolveSalesforceAccess,
  type SalesforceAccess,
  type SalesforceCallContext,
} from './client';

export interface SalesforceAuth {
  /** why: for log and error context, which mechanism actually made the call. */
  readonly kind: 'oauth' | 'denied';
  /** invariant: a string is a human-readable reason there is no credential. */
  resolve(): Promise<SalesforceAccess | string>;
}

/** invariant: production's only implementation. */
export function oauthSalesforceAuth(context: SalesforceCallContext): SalesforceAuth {
  return {
    kind: 'oauth',
    resolve: () => resolveSalesforceAccess(context),
  };
}

/** why: for suites that register the tools with no grant behind them. */
export function deniedSalesforceAuth(): SalesforceAuth {
  return {
    kind: 'denied',
    resolve: async () =>
      'No Salesforce credential is configured for this connector — this call is always denied, ' +
      'on purpose, to prove the tools handle that instead of crashing.',
  };
}
