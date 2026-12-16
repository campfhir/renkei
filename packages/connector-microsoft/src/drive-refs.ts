/**
 * why: a drive document's refId is `${driveId}/${itemId}`, for SharePoint
 * libraries and personal OneDrive alike, and not the `${upn}/${kind}/${id}`
 * shape mail, calendar and tasks use. Those are indexed into their owner's
 * view alone, so ownership is their ACL and the owner belongs in the ref. A
 * document is shared: the person who indexed it is not the set of people
 * who may read it, so an owner segment would be wrong for everyone but one
 * user. What identifies a document is where it lives, and the live gate
 * decides who may see it (see drive-verifier.ts).
 *
 * why: personal OneDrive uses the same scheme even though owner-equality
 * would happen to work there. Two schemes would make the gate's correctness
 * depend on which pipeline wrote the row, and
 * `AccessVerifier.verifyAccess` receives only `{provider, refId}`, never
 * metadata, so there is no fast path to take anyway.
 *
 * invariant: chunked documents get a `#0001` suffix appended by chunkRefId.
 * Both parsers below strip it, so a chunk ref resolves to the same document
 * as its parent.
 */

/**
 * security: a separate key from 'microsoft' on purpose. The provider column
 * selects the ACL verifier, and these rows need the live one rather than
 * mail's owner-equality check. It also keeps the Microsoft disconnect purge
 * (which deletes `${upn}/`-prefixed chunks under provider 'microsoft')
 * clear of documents a departing user merely indexed.
 */
export const SHAREPOINT_KNOWLEDGE_PROVIDER = 'sharepoint';

export function sharepointRefId(driveId: string, itemId: string): string {
  return `${driveId}/${itemId}`;
}

function baseRefOf(refId: string): string {
  const hash = refId.indexOf('#');
  return hash > 0 ? refId.slice(0, hash) : refId;
}

/**
 * security: null for a malformed refId, which must deny downstream, per the
 * gate's default-deny contract.
 *
 * vendor: Graph drive ids are URL-safe base64 with no '/', while item ids
 * are opaque. Splitting on the first separator gives the remainder to the
 * item id, the tolerant reading of the two.
 */
export function partsOfSharepointRefId(refId: string): { driveId: string; itemId: string } | null {
  const base = baseRefOf(refId);
  const slash = base.indexOf('/');
  if (slash <= 0) return null;
  const driveId = base.slice(0, slash);
  const itemId = base.slice(slash + 1);
  return driveId && itemId ? { driveId, itemId } : null;
}
