/**
 * why: injected, not resolved inline, the EntraAuth shape: resolving is the
 * only thing a suite needs to swap.
 *
 * invariant: scope enforcement stays at registration (fabricScopeFor +
 * withScopeGate).
 */

import { resolveFabricAccess, type FabricAccess, type FabricCallContext } from './client';

export interface FabricAuth {
  readonly kind: 'oauth' | 'denied';
  resolve(): Promise<FabricAccess | string>;
}

/** invariant: production's only implementation. */
export function oauthFabricAuth(context: FabricCallContext): FabricAuth {
  return { kind: 'oauth', resolve: () => resolveFabricAccess(context) };
}
