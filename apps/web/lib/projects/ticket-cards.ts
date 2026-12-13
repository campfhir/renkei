/**
 * A deliverable's tickets as Jira has them today, read as the person
 * looking: on their own Jira connection, else an organization account
 * open to them (lib/organization-accounts). Someone with neither sees
 * the keys alone, and a ticket Jira will not show them has no card:
 * the project never shows a person what Jira would not.
 */

import { ATLASSIAN_GATEWAY } from '@renkei/connector-atlassian';
import { delegateGrants, grantFetch, type AuthedFetch } from '@renkei/delegate-client';
import { asRecord, isString } from '@renkei/guards';
import { ATLASSIAN, ATLASSIAN_JSM, readAtlassianMetadata } from '@renkei/provider-grants';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { issueUrl, jiraFetch } from '@/lib/mcp-tools/common';
import { connectionFor } from '@/lib/organization-accounts/connection';
import { stageOf, type TicketCard } from './tickets';

interface JiraSite {
  auth: AuthedFetch;
  cloudId: string;
  siteUrl: string;
}

/** The Jira this person reads tickets on; a Service Management connection does when they have no other. */
async function jiraSiteFor(subject: string): Promise<JiraSite | null> {
  const [jira, jsm] = await Promise.all([
    connectionFor('jira', { subject }),
    connectionFor('jsm', { subject }),
  ]);
  const connection = jira ?? jsm;
  if (!connection) return null;
  const ref = {
    provider: jira ? ATLASSIAN : ATLASSIAN_JSM,
    accountId: connection.row.provider_account_id,
  };
  const described = await delegateGrants().describe(ref);
  if (!described.ok) return null;
  const site = readAtlassianMetadata(described.val.metadata);
  if (!site.cloudId || !site.siteUrl) return null;
  return { auth: grantFetch(ref), ...site };
}

async function cardOf(site: JiraSite, key: string): Promise<TicketCard | null> {
  const response = await jiraFetch(
    `${ATLASSIAN_GATEWAY}/jira/${site.cloudId}/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,status`,
    site.auth
  );
  if (!response.ok) return null;
  const fields = asRecord(asRecord(await response.json().catch(() => null)).fields);
  const status = asRecord(fields.status);
  if (!isString(fields.summary)) return null;
  return {
    title: fields.summary,
    status: isString(status.name) ? status.name : '',
    stage: stageOf(asRecord(status.statusCategory).key),
    url: issueUrl(site.siteUrl, key),
  };
}

/**
 * These tickets as `subject` may read them, by key. `connected` is
 * false when they have no Jira to ask; a ticket that could not be read
 * is null.
 */
export async function ticketCards(
  subject: string,
  keys: readonly string[]
): Promise<{ connected: boolean; cards: Map<string, TicketCard | null> }> {
  const cards = new Map<string, TicketCard | null>(keys.map((key) => [key, null]));
  if (keys.length === 0) return { connected: true, cards };
  const site = await jiraSiteFor(subject);
  if (!site) return { connected: false, cards };
  await Promise.all(
    keys.map(async (key) => {
      try {
        cards.set(key, await cardOf(site, key));
      } catch (error) {
        // Jira's own no (no such ticket, not theirs to open) lands here too.
        logger.debug(
          '{actor} opened a deliverable tied to ticket {key}, but Jira did not show it to them; the key is shown without its title: {error}',
          {
            component: 'projects/tickets',
            ...(await whoIs(subject)),
            key,
            error: error instanceof Error ? error.message : String(error),
          }
        );
      }
    })
  );
  return { connected: true, cards };
}
