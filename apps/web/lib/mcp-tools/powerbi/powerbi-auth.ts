/**
 * How the powerbi_ tools reach Power BI — injected, not resolved inline, the
 * FabricAuth shape: resolving is the only thing a suite needs to swap.
 * Scope enforcement stays at registration (powerbiScopeFor + withScopeGate).
 */

import { resolvePowerBiAccess, type PowerBiAccess, type PowerBiCallContext } from './client';

export interface PowerBiAuth {
  readonly kind: 'oauth' | 'denied';
  resolve(): Promise<PowerBiAccess | string>;
}

/** Production's only implementation: the caller's own Power BI grant. */
export function oauthPowerBiAuth(context: PowerBiCallContext): PowerBiAuth {
  return { kind: 'oauth', resolve: () => resolvePowerBiAccess(context) };
}
