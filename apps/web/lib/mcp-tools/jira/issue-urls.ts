/**
 * vendor: a Jira Service Management ticket lives at two URLs that are not
 * interchangeable: `/browse/ENG-789`, which agents can open and customers
 * cannot, and the customer portal request, which is what a reporter is meant
 * to be sent.
 *
 * why: replies used to offer only the browse link, so anything passed on to a
 * requester was a link they had no licence to open.
 *
 * why: which one applies is a property of the project, not the issue, so it
 * is looked up once per project and cached. Project types effectively never
 * change, and decorating a link must not cost a request per reply.
 *
 * invariant: a failed lookup yields the browse link alone. Guessing the other
 * way would hand out a portal URL that 404s for every ordinary Jira project.
 *
 * why: named issue-urls, not issue-links, because `issue-links.ts` is the
 * tools for linking issues to each other.
 */

import { granularJiraScopes, type JiraAuth } from './jira-auth';
import { issueUrl, requestUrl } from '../common';
import { isRecord } from '@renkei/guards';

interface CacheEntry {
  serviceDesk: boolean;
  expiresAt: number;
}

const CACHE_TTL_MS = 60 * 60_000;
const cache = new Map<string, CacheEntry>();

/** vendor: Jira guarantees the key is the project prefix, so `ENG-789` gives `ENG`. */
export function projectKeyOf(issueKey: string): string {
  const dash = issueKey.lastIndexOf('-');
  return dash > 0 ? issueKey.slice(0, dash) : issueKey;
}

/**
 * invariant: never throws. Decorating a link is not worth failing a write
 * that already succeeded.
 */
export async function isServiceDeskProject(
  siteUrl: string,
  auth: JiraAuth,
  projectKey: string
): Promise<boolean> {
  const key = `${siteUrl}:${projectKey.toUpperCase()}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) return hit.serviceDesk;

  let serviceDesk = false;
  try {
    const response = await auth.fetch(
      granularJiraScopes('jira_list_projects', true),
      `/rest/api/3/project/${encodeURIComponent(projectKey)}`
    );
    if (response.ok) {
      const body: unknown = await response.json().catch(() => null);
      if (isRecord(body) && body.projectTypeKey === 'service_desk') serviceDesk = true;
    }
  } catch {
    // why: leave it false: browse-only is always a valid answer.
  }

  cache.set(key, { serviceDesk, expiresAt: now + CACHE_TTL_MS });
  return serviceDesk;
}

export interface IssueLinkTarget {
  label: string;
  url: string;
}

/**
 * invariant: agent view first.
 *
 * why: both are returned for a service-desk ticket because both audiences are
 * real. Whoever is working it needs the Jira view, and whoever reported it
 * can only use the portal.
 */
export async function issueLinkTargets(
  siteUrl: string,
  auth: JiraAuth,
  issueKey: string
): Promise<IssueLinkTarget[]> {
  const links: IssueLinkTarget[] = [{ label: 'Open in Jira', url: issueUrl(siteUrl, issueKey) }];
  if (await isServiceDeskProject(siteUrl, auth, projectKeyOf(issueKey))) {
    links.push({ label: 'Customer portal', url: requestUrl(siteUrl, issueKey) });
  }
  return links;
}

export async function issueLinksMarkdown(
  siteUrl: string,
  auth: JiraAuth,
  issueKey: string
): Promise<string> {
  const links = await issueLinkTargets(siteUrl, auth, issueKey);
  return links.map((link) => `[${link.label}](${link.url})`).join(' · ');
}

/** why: a test seam. */
export function clearProjectTypeCache(): void {
  cache.clear();
}
