/**
 * What a person could connect and has not: offered to them by their
 * organization, with nothing of theirs connected. What a chat's model is
 * told it cannot see yet (lib/chat/connect-brief.ts) and what a bot's
 * page offers to connect when its job calls for it (setup.model.ts).
 */

import type { ConnectorEntry } from '@/lib/connector-catalog';
import { resolveAudienceAllows } from './audience';
import { resolveUserCatalog } from './user-catalog';

export type ConnectOffer = Pick<ConnectorEntry, 'capabilityKey' | 'label' | 'summary'>;

/** Of what is offered, what is not connected. */
export function unconnected<Entry extends ConnectOffer>(
  offered: readonly Entry[],
  connected: ReadonlySet<string>
): Entry[] {
  return offered.filter((entry) => !connected.has(entry.capabilityKey));
}

/** Those for a person, from their catalog. One that cannot be read offers nothing. */
export async function couldConnect(subject: string): Promise<ConnectOffer[]> {
  try {
    const catalog = await resolveUserCatalog(subject, {
      audienceAllows: await resolveAudienceAllows(subject),
    });
    return unconnected(catalog.available, catalog.connected).map((entry) => ({
      capabilityKey: entry.capabilityKey,
      label: entry.label,
      summary: entry.summary,
    }));
  } catch {
    return [];
  }
}
