/**
 * How a code space is named on the sandbox worker. The worker scopes
 * everything it holds by (tenantId, subject); a code space's checkout
 * and environment belong to the SPACE, not to whoever is chatting in
 * it, so every member works in one checkout with one environment — and
 * the worker's per-caller isolation (its own uid, its own 0700 directory)
 * becomes per-space isolation. The subject is a tag no person can
 * carry, so it can never collide with a real caller's scratch space.
 */

import type { SandboxTarget } from '@renkei/sandbox-client';

export function codeSpaceTarget(spaceId: string): SandboxTarget {
  return { subject: `code-project:${spaceId}` };
}
