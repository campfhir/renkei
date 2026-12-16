/**
 * invariant: the servers and orgs a person is connected to, by product: what a
 * chat or an agent can be kept to some of (instance-keys.ts withinInstances).
 *
 * security: only those the org offers this person, so one outside their
 * audience is never named.
 */

import { resolveAudienceAllows } from './audience';
import { parseInstanceKey } from './instance-keys';
import { resolveUserCatalog } from './user-catalog';

export interface ConnectedInstance {
  /** example: `mirth:<id>`, `salesforce:<org>`. */
  key: string;
  /** example: what the Connectors page calls it, "Mirth Connect · Production". */
  label: string;
}

export async function connectedInstances(
  subject: string
): Promise<Map<string, ConnectedInstance[]>> {
  const catalog = await resolveUserCatalog(subject, {
    audienceAllows: await resolveAudienceAllows(subject),
  });
  const byProduct = new Map<string, ConnectedInstance[]>();
  for (const entry of catalog.available) {
    const instance = parseInstanceKey(entry.capabilityKey);
    if (!instance || !catalog.connected.has(entry.capabilityKey)) continue;
    const list = byProduct.get(instance.product) ?? [];
    list.push({ key: entry.capabilityKey, label: entry.label });
    byProduct.set(instance.product, list);
  }
  return byProduct;
}
