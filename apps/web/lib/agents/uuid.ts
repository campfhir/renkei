/**
 * why: the builder's modules load in both runtimes. `node:crypto` would break
 * the client bundle, and the bare Web Crypto call reads as a mistake at call
 * sites without this name.
 */
export function randomUUID(): string {
  return globalThis.crypto.randomUUID();
}
