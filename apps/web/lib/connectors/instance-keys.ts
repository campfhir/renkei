/**
 * A connector that is one of several of its product: a Mirth Connect or
 * ADManager Plus server, or a Salesforce org, that the organization
 * registered. Each is a connector of its own, added, removed and scoped by
 * its own key, `<product>:<instance id>` (a Salesforce org's id is its
 * connector key), while the product's tools stay one set that names the
 * server or org per call.
 */

/** The products registered server by server. */
export const SERVER_PRODUCTS = ['mirth', 'admanager'] as const;

export type ServerProduct = (typeof SERVER_PRODUCTS)[number];

/** The products registered org by org: Salesforce, and its admin connector. */
export const ORG_PRODUCTS = ['salesforce', 'salesforce-admin'] as const;

export type OrgProduct = (typeof ORG_PRODUCTS)[number];

/** The products whose every registered server or org is a connector of its own. */
export const INSTANCE_PRODUCTS = [...SERVER_PRODUCTS, ...ORG_PRODUCTS] as const;

export type InstanceProduct = (typeof INSTANCE_PRODUCTS)[number];

export function instanceKey(product: InstanceProduct, instanceId: string): string {
  return `${product}:${instanceId}`;
}

/** The product and server a key names, or null for any other connector's key. */
export function parseInstanceKey(
  key: string
): { product: InstanceProduct; instanceId: string } | null {
  const product = INSTANCE_PRODUCTS.find((candidate) => key.startsWith(`${candidate}:`));
  if (!product) return null;
  const instanceId = key.slice(product.length + 1);
  return instanceId ? { product, instanceId } : null;
}

/** The product a key belongs to: its own for a server's key, else the key itself. */
export function productOfKey(key: string): string {
  return parseInstanceKey(key)?.product ?? key;
}

/**
 * A person's added connectors with each product key from before servers
 * were connectors of their own read as every server of that product: what
 * they had added then stays added.
 */
export function withProductsAsInstances(
  added: readonly string[],
  instanceIds: Readonly<Record<InstanceProduct, readonly string[]>>
): string[] {
  const keys: string[] = [];
  for (const key of added) {
    const product = INSTANCE_PRODUCTS.find((candidate) => candidate === key);
    const expanded = product ? instanceIds[product].map((id) => instanceKey(product, id)) : [key];
    for (const each of expanded) if (!keys.includes(each)) keys.push(each);
  }
  return keys;
}
