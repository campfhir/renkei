/**
 * security: the v1 ACL is that the meeting host owns the transcript
 * (connector data contract item #5; RENKEI.md Decision #18). Who hosted a
 * meeting is fixed when it happens and can never drift the way room
 * membership can, so the ref bakes it in as `${hostEmail}/${meetingUuid}`
 * and verification is a pure string check, no network.
 *
 * todo: participant-based ACL, letting attendees see transcripts of
 * meetings they were in, via Zoom's past-participants API. It widens
 * access, so host-only shipped first.
 *
 * invariant: the email cannot contain '/', so the first '/' always ends
 * the host segment. Everything after it is the meeting uuid, which may
 * itself contain '/', '=', '+', optionally followed by a chunk suffix like
 * `#0001` or `#summary` appended by the indexer. None of that disturbs
 * host extraction.
 */

import type { AccessVerifier, SourceRef } from '@renkei/gates';
import { ok } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';

export function zoomRefId(hostEmail: string, meetingUuid: string): string {
  return `${hostEmail.toLowerCase()}/${meetingUuid}`;
}

export function hostOfZoomRefId(refId: string): string | null {
  const slash = refId.indexOf('/');
  return slash > 0 ? refId.slice(0, slash).toLowerCase() : null;
}

export function createZoomAccessVerifier(): AccessVerifier {
  return {
    provider: 'zoom',
    ownerScoped: true,
    async verifyAccess(
      userId: string,
      refs: readonly SourceRef[]
    ): Promise<Result<SourceRef[], 'VERIFICATION_FAILED'>> {
      const user = userId.trim().toLowerCase();
      const allowed =
        user.length === 0 ? [] : refs.filter((ref) => hostOfZoomRefId(ref.refId) === user);
      return ok(allowed.map((ref) => ({ ...ref })));
    },
  };
}
