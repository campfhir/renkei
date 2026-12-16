/**
 * why: the browser-safe half of lib/insecure-transport.ts. Client
 * components (the instance and connector admin forms) import this for
 * their banners; the DNS-backed verdict that gates a save cannot run in a
 * browser and stays on the server.
 */

export type InsecureTransportMode = 'tls_verify_off' | 'plaintext_http';

export const INSECURE_MODE_LABELS: Record<InsecureTransportMode, string> = {
  tls_verify_off: 'certificate verification off',
  plaintext_http: 'plaintext HTTP allowed',
};

export function insecureTransportModes(input: {
  tlsVerify?: boolean;
  allowInsecureHttp?: boolean;
}): InsecureTransportMode[] {
  const modes: InsecureTransportMode[] = [];
  if (input.tlsVerify === false) modes.push('tls_verify_off');
  if (input.allowInsecureHttp === true) modes.push('plaintext_http');
  return modes;
}

/**
 * why: Mirth and ADManager instances carry a free label (`prod`, `test`,
 * `site-a`…), defaulting to `prod`. The production spellings are matched
 * as whole words.
 *
 * example: `prod`, `production`, `prd`, `us-prod` and `PROD 2` count;
 * `preprod` and `product-test` do not.
 */
export function isProductionLabel(environment: string): boolean {
  return /(^|[^a-z])(prod|production|prd|live)([^a-z]|$)/i.test(environment.trim());
}
