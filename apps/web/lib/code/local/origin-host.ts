/**
 * Which code host a local folder's `origin` is on, read from the remote's
 * URL as git keeps it: `git@github.com:acme/site.git`,
 * `https://github.com/acme/site`, `ssh://git@bitbucket.org/acme/site.git`,
 * with or without a user, a port or the `.git`. Only github.com and
 * bitbucket.org are named: the hosts a person connects on the server
 * (repo-host.ts). Any other remote is a remote the machine alone knows.
 */

import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';

export interface OriginHost {
  provider: typeof GITHUB | typeof ATLASSIAN_BITBUCKET;
  /** What the host calls the repository: `owner/name`. */
  fullName: string;
  /** The repository's page on the host. */
  url: string;
  /** The host's name, as a person reads it. */
  hostName: 'GitHub' | 'Bitbucket';
}

const HOSTS: Record<string, Pick<OriginHost, 'provider' | 'hostName'>> = {
  'github.com': { provider: GITHUB, hostName: 'GitHub' },
  'bitbucket.org': { provider: ATLASSIAN_BITBUCKET, hostName: 'Bitbucket' },
};

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

export function hostOfOrigin(remote: string | null): OriginHost | null {
  if (!remote) return null;
  const where = locate(remote.trim());
  if (!where) return null;
  const host = HOSTS[where.host.toLowerCase()];
  if (!host) return null;
  const parts = where.path
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.git$/, '')
    .split('/');
  if (parts.length !== 2 || !parts.every((part) => SEGMENT.test(part) && part !== '..')) {
    return null;
  }
  const fullName = parts.join('/');
  return { ...host, fullName, url: `https://${where.host.toLowerCase()}/${fullName}` };
}

/** The host and the path of a remote, in URL form or git's scp-like one. */
function locate(remote: string): { host: string; path: string } | null {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(remote)) {
    try {
      const url = new URL(remote);
      return { host: url.hostname, path: decodeURIComponent(url.pathname) };
    } catch {
      return null;
    }
  }
  // git@github.com:acme/site.git — a colon before any slash.
  const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/.exec(remote);
  return scp ? { host: scp[1], path: scp[2] } : null;
}
