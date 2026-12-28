/**
 * What a chat's model is told about the things this person could connect
 * and has not. Without it the model has no tools for their mail or their
 * tickets and no way to know any exist: asked what is on the calendar, it
 * can only say it cannot tell. With it, it says what is missing and offers
 * it in a card (chat_offer_connectors, connector-offer.ts), which connects
 * it and comes back to the chat.
 *
 * Only what the organization offers this person is named, in the words
 * the Connectors page offers it in (connector-benefits.ts).
 */

import type { ConnectorEntry } from '@/lib/connector-catalog';
import { benefitOf } from '@/lib/connector-benefits';
import { resolveAudienceAllows } from '@/lib/connectors/audience';
import { mcpCapabilityKey } from '@renkei/connector-mcp';
import { resolveUserCatalog } from '@/lib/connectors/user-catalog';
import { OFFER_CONNECTORS_TOOL, UNAVAILABLE_TOOLS_TOOL } from './connector-offer';

/** How many are named; the rest are counted, and the Connectors page lists them. */
export const CONNECT_BRIEF_NAMED = 12;

type Offer = Pick<ConnectorEntry, 'capabilityKey' | 'label' | 'summary'>;

/** What the person could connect: offered to them, and not connected. */
export function unconnected<Entry extends Offer>(
  offered: readonly Entry[],
  connected: ReadonlySet<string>
): Entry[] {
  return offered.filter((entry) => !connected.has(entry.capabilityKey));
}

/** The brief for those, or null when there is nothing left to connect. */
export function connectBriefOf(offers: readonly Offer[]): string | null {
  if (offers.length === 0) return null;
  const named = offers.slice(0, CONNECT_BRIEF_NAMED);
  const more = offers.length - named.length;
  const lines = named.map(
    (entry) => `- ${entry.capabilityKey} (${entry.label}): ${benefitOf(entry)}`
  );
  if (more > 0) lines.push(`- and ${more} more, listed on the Connectors page.`);
  return [
    'What this person could connect to Renkei and has not (their organization offers it). You have no tools for any of these yet:',
    ...lines,
    `When what they ask needs one of these, say in a sentence that you cannot see it until it is connected, then call ${OFFER_CONNECTORS_TOOL} with its key ("microsoft", "jira"): the person gets a card that connects it and brings them back here. Something they have connected and this chat has switched off is offered the same way; ${UNAVAILABLE_TOOLS_TOOL} lists those. Do not bring one up when what they ask does not need it.`,
  ].join('\n');
}

/** The brief for a person, from their catalog. One that cannot be read says nothing. */
export async function connectBriefFor(subject: string): Promise<string | null> {
  try {
    const catalog = await resolveUserCatalog(subject, {
      audienceAllows: await resolveAudienceAllows(subject),
    });
    // A server that asks for no sign-in is theirs once they have added it.
    const taken = catalog.mcpServers
      .filter((server) => server.authMode !== 'oauth')
      .map((server) => mcpCapabilityKey(server.slug))
      .filter((key) => catalog.added.includes(key));
    return connectBriefOf(
      unconnected(catalog.available, new Set([...catalog.connected, ...taken]))
    );
  } catch {
    return null;
  }
}
