import net from 'node:net';
import {
  guardedFetch,
  resolvePublicAddress,
  type GuardedFetchDeps,
  type GuardedFetchInit,
} from '@renkei/connector-sandbox';

/**
 * security: URLs from tenant configuration or a discovery document (OIDC
 * issuer, discovery and token endpoints above all) go through this guard.
 * Without it, a caller who can set (or, on an unconfigured tenant,
 * bootstrap) an OIDC discovery URL could make the server issue requests to
 * `169.254.169.254` (cloud metadata), `localhost` or other internal hosts,
 * and read back the status and parsed fields.
 *
 * security: three layers. `assertSafeHttpsUrl` is synchronous and DNS-free:
 * https only, no IP literals in private or reserved ranges, no `localhost`
 * family. `assertPublicHttpsUrl` adds a DNS resolution whose every A/AAAA
 * answer must be a public address, catching a hostname that points at an
 * internal IP. `safeFetch` makes the request through
 * @renkei/connector-sandbox's `guardedFetch`: every redirect's Location is
 * re-run through the guard (an http:// downgrade or a private target is
 * refused, at most five hops), and each hop is dialled at the very address
 * its resolution verified, closing the DNS-rebinding window a
 * resolve-then-fetch check leaves open.
 *
 * why: the structural checks are kept here, verbatim, rather than imported:
 * they are the file's own tested contract and the sandbox package's copy is
 * the same code. The resolution and the request are shared, so the two
 * guards cannot drift on what matters most.
 */
export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedUrlError';
  }
}

const BLOCKED_HOSTNAMES = new Set(['localhost']);

function isBlockedIPv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 0) return true; // invariant: 0.0.0.0/8 "this host"
  if (a === 10) return true; // invariant: 10.0.0.0/8 private
  if (a === 127) return true; // invariant: 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // invariant: 169.254.0.0/16 link-local (169.254.169.254 metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // invariant: 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // invariant: 192.168.0.0/16 private
  if (a === 100 && b >= 64 && b <= 127) return true; // invariant: 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // invariant: 224.0.0.0/3 multicast + reserved
  return false;
}

function isBlockedIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true; // invariant: loopback / unspecified
  if (lower.startsWith('fe80')) return true; // invariant: link-local fe80::/10
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // invariant: unique-local fc00::/7
  const mapped = lower.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/); // invariant: IPv4-mapped
  if (mapped) return isBlockedIPv4(mapped[1]);
  return false;
}

export function isBlockedIP(ip: string): boolean {
  if (net.isIPv4(ip)) return isBlockedIPv4(ip);
  if (net.isIPv6(ip)) return isBlockedIPv6(ip);
  return false;
}

export function assertSafeHttpsUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError('URL is not valid');
  }
  if (url.protocol !== 'https:') {
    throw new BlockedUrlError('only https URLs are allowed');
  }
  // vendor: URL keeps IPv6 hosts in brackets; strip them for the IP checks.
  const host = url.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.localhost')) {
    throw new BlockedUrlError('host is not allowed');
  }
  if (net.isIP(host) && isBlockedIP(host)) {
    throw new BlockedUrlError('host resolves to a private or reserved address');
  }
  return url;
}

/**
 * security: a DNS failure is a refusal (BlockedUrlError "could not
 * resolve"), never a pass-through to the real request.
 */
export async function assertPublicHttpsUrl(raw: string): Promise<URL> {
  const url = assertSafeHttpsUrl(raw);
  try {
    await resolvePublicAddress(url.hostname);
  } catch (error) {
    // why: the sandbox package's BlockedUrlError is a different class; callers
    // here check against this file's.
    throw new BlockedUrlError(error instanceof Error ? error.message : 'host is not allowed');
  }
  return url;
}

/**
 * security: use for every request whose URL is derived from tenant config
 * or a discovery document.
 */
export async function safeFetch(
  raw: string,
  init?: GuardedFetchInit,
  deps?: GuardedFetchDeps
): Promise<Response> {
  try {
    return await guardedFetch(raw, init, deps);
  } catch (error) {
    if (error instanceof Error && error.name === 'BlockedUrlError') {
      throw new BlockedUrlError(error.message);
    }
    throw error;
  }
}
