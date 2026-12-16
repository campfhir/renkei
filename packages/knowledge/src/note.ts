/**
 * invariant: provider 'note' marks authored knowledge, written into Renkei
 * by a person or their agent over MCP. Everything else in knowledge_chunks
 * is ingested from a provider by the pipeline.
 *
 * security: the gate default-denies providers with no registered verifier,
 * so authored rows are invisible to search until this verifier is wired in.
 * The verifier is a pure ownership check: the ref bakes the author's email
 * in as `${ownerEmail}/${noteId}` (the zoom pattern: an email cannot
 * contain '/', so the first '/' always ends the owner segment) and only the
 * author reads their notes. An agent's notes belong to its owner: agents
 * act under the owner's identity, so what they write is readable exactly
 * where the owner reads.
 *
 * security: ingested knowledge is immutable by construction, not by a
 * check. The note tools never take a provider argument and only ever
 * address `note` refs under the caller's own email prefix, so
 * jira/confluence/microsoft/webex/zoom rows are unreachable from them.
 * AUTHORED_PROVIDERS names the writable set for the day a second authored
 * provider exists.
 */

import type { AccessVerifier, SourceRef } from '@renkei/gates';
import { ok } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';

export const NOTE_KNOWLEDGE_PROVIDER = 'note';

/** security: the only providers whose rows MCP write tools may touch. */
export const AUTHORED_PROVIDERS: readonly string[] = [NOTE_KNOWLEDGE_PROVIDER];

/**
 * why: notes chunk without overlap, unlike pipeline content. An edit
 * surface must reconstruct the exact original by concatenating chunks in
 * order, and overlap would weld duplicated seams into every re-save.
 * Retrieval loses a little cross-chunk context; notes are short and titled,
 * so the trade goes the other way from mail and documents.
 */
export const NOTE_CHUNKING = { maxChars: 2_000, overlap: 0 } as const;

export function noteRefId(ownerEmail: string, noteId: string): string {
  return `${ownerEmail.toLowerCase()}/${noteId}`;
}

/** invariant: chunk suffixes (`#0001`) don't disturb the owner segment. */
export function ownerOfNoteRefId(refId: string): string | null {
  const slash = refId.indexOf('/');
  return slash > 0 ? refId.slice(0, slash).toLowerCase() : null;
}

export function createNoteAccessVerifier(): AccessVerifier {
  return {
    provider: NOTE_KNOWLEDGE_PROVIDER,
    ownerScoped: true,
    async verifyAccess(
      userId: string,
      refs: readonly SourceRef[]
    ): Promise<Result<SourceRef[], 'VERIFICATION_FAILED'>> {
      const user = userId.trim().toLowerCase();
      const allowed =
        user.length === 0 ? [] : refs.filter((ref) => ownerOfNoteRefId(ref.refId) === user);
      return ok(allowed.map((ref) => ({ ...ref })));
    },
  };
}
