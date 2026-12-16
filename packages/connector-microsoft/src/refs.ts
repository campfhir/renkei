/**
 * security: the retrieval gate's ACL decision hangs on this refId, so its
 * shape is a contract.
 *
 * invariant: `${upn}/${kind}/${id}`. The owner's UPN comes first, so
 * ownership can be read back without knowing the kind or the object id,
 * which is opaque, assigned by Graph and not guaranteed free of '/'. Long
 * documents are indexed as chunks with a `#0001`-style suffix after the id,
 * and a suffixed refId parses the same way.
 *
 * vendor: Graph treats UPNs case-insensitively but reports them in mixed
 * case. The UPN is lowercased at construction so comparison is
 * byte-equality.
 */

export type MicrosoftRefKind = 'msg' | 'evt' | 'task';

export function microsoftRefId(upn: string, kind: MicrosoftRefKind, id: string): string {
  return `${upn.toLowerCase()}/${kind}/${id}`;
}

/**
 * security: null means the ref is malformed (no separator, or an empty
 * owner segment) and must deny downstream.
 */
export function ownerOfMicrosoftRefId(refId: string): string | null {
  const slash = refId.indexOf('/');
  if (slash <= 0) return null;
  return refId.slice(0, slash).toLowerCase();
}

/**
 * invariant: everything after `${upn}/${kind}/`, chunk suffix included.
 * Null means the ref is malformed.
 *
 * why: the override flow (a mailbox owner correcting their own message)
 * recovers the id to re-fetch from this, since bodies are never persisted
 * at rest.
 */
export function objectIdOfMicrosoftRefId(refId: string): string | null {
  const firstSlash = refId.indexOf('/');
  if (firstSlash <= 0) return null;
  const secondSlash = refId.indexOf('/', firstSlash + 1);
  if (secondSlash === -1) return null;
  const id = refId.slice(secondSlash + 1);
  return id || null;
}
