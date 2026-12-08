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
 * Whether a run kept to some servers and orgs (`only`) may reach `key`.
 * `only` is a list of server and org keys, read product by product: a
 * product with one named is kept to those named, a product with none
 * named is left whole. A product's own key is not a server, so it always
 * passes, and no list is every one.
 */
export function withinInstances(key: string, only: readonly string[] | undefined): boolean {
  const instance = parseInstanceKey(key);
  if (only === undefined || instance === null || only.includes(key)) return true;
  return !only.some((named) => parseInstanceKey(named)?.product === instance.product);
}

/**
 * Whether one of a product's servers (`all`) is on in a list read product
 * by product (withinInstances): every one is until some are named.
 */
export function instanceOn(named: readonly string[], all: readonly string[], key: string): boolean {
  return !all.some((candidate) => named.includes(candidate)) || named.includes(key);
}

/**
 * The list after one of a product's servers is ticked or unticked. With
 * every one ticked none is named, so a server connected later is on too;
 * the last one stays ticked, since none at all is not a choice here.
 */
export function toggledInstances(
  named: readonly string[],
  all: readonly string[],
  key: string,
  on: boolean
): string[] {
  const ticked = all.filter((candidate) =>
    candidate === key ? on : instanceOn(named, all, candidate)
  );
  if (ticked.length === 0) return [...named].sort();
  const rest = named.filter((candidate) => !all.includes(candidate));
  return [...rest, ...(ticked.length < all.length ? ticked : [])].sort();
}

/**
 * A list read product by product with some servers taken away, never any
 * given back: the one change to it that needs no person. `byProduct` is
 * every server the owner is connected to. Refused for a key that is not
 * one of them, one already off, or the last one on of its product (none
 * at all is not a choice: take the tool away instead).
 */
export function withoutInstances(
  named: readonly string[],
  byProduct: Readonly<Record<string, readonly string[]>>,
  remove: readonly string[]
): { ok: true; named: string[] } | { ok: false; key: string; why: 'unknown' | 'off' | 'last' } {
  let next = [...named];
  for (const key of remove) {
    const all = byProduct[parseInstanceKey(key)?.product ?? ''] ?? [];
    if (!all.includes(key)) return { ok: false, key, why: 'unknown' };
    if (!instanceOn(next, all, key)) return { ok: false, key, why: 'off' };
    const on = all.filter((candidate) => instanceOn(next, all, candidate));
    if (on.length === 1) return { ok: false, key, why: 'last' };
    next = toggledInstances(next, all, key, false);
  }
  return { ok: true, named: next };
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
