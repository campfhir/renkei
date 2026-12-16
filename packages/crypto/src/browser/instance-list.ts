/**
 * security: the delegate's signed instance list (docs/delegate-key-design.md,
 * "Which delegate am I sealing to?") is what a browser verifies before it
 * seals a person's key to an instance it has not seen.
 *
 * invariant: one canonical string, built the same way on both sides. It
 * is sorted, so the order the rows came back in does not matter, and
 * carries a version tag so a later shape cannot be mistaken for this one.
 */

export const INSTANCE_LIST_TAG = 'renkei/delegate-instances/v1';

export interface SignedInstance {
  id: string;
  /** invariant: a raw X25519 public key, base64. */
  publicKey: string;
}

/** invariant: the bytes a signature covers are the tag, then `id:publicKey` per instance, sorted, newline-joined. */
export function instanceListMessage(instances: readonly SignedInstance[]): string {
  const lines = instances.map((instance) => `${instance.id}:${instance.publicKey}`).sort();
  return [INSTANCE_LIST_TAG, ...lines].join('\n');
}
