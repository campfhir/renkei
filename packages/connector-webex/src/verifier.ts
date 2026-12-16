/**
 * security: a WebEx message's access rule is its room's membership
 * (connector data contract item #5; RENKEI.md Decision #18), so the ref
 * encodes the room, `${roomId}/${messageId}`, and verification asks WebEx,
 * live, whether the requesting user is currently a member. One membership
 * call covers every ref in the same room: that is deduplication of
 * identical object-level checks, not a weakening of them, since every
 * message in a room shares exactly this rule.
 *
 * security: everything unresolvable (a malformed ref, an API failure)
 * denies, per the gate's default-deny contract.
 */

import type { AccessVerifier, SourceRef, VerifyContext } from '@renkei/gates';
import { ok } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { WebexClient } from './client';

export function webexRefId(roomId: string, messageId: string): string {
  return `${roomId}/${messageId}`;
}

function roomOf(refId: string): string | null {
  const slash = refId.indexOf('/');
  return slash > 0 ? refId.slice(0, slash) : null;
}

export function createWebexAccessVerifier(
  client: Pick<WebexClient, 'isRoomMember'>
): AccessVerifier {
  return {
    provider: 'webex',
    async verifyAccess(
      userEmail: string,
      refs: readonly SourceRef[],
      context?: VerifyContext
    ): Promise<Result<SourceRef[], 'VERIFICATION_FAILED'>> {
      const rooms = new Set<string>();
      for (const ref of refs) {
        const room = roomOf(ref.refId);
        if (room) rooms.add(room);
      }

      const allowedRooms = new Set<string>();
      await Promise.all(
        [...rooms].map(async (roomId) => {
          // security: an unverifiable room's messages stay denied.
          try {
            const member = await client.isRoomMember(roomId, userEmail);
            if (member.ok && member.val) allowedRooms.add(roomId);
            else if (!member.ok) {
              context?.log?.warn('webex access check failed for a room: {error}', {
                roomId,
                error: member.err.message ?? member.err.type,
              });
            }
          } catch (error) {
            context?.log?.warn('webex access check threw for a room: {error}', {
              roomId,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        })
      );

      const allowed = refs.filter((ref) => {
        const room = roomOf(ref.refId);
        return room !== null && allowedRooms.has(room);
      });
      return ok(allowed.map((ref) => ({ ...ref })));
    },
  };
}

/**
 * security: no bot exists, so membership is asked with the requesting
 * user's own client, resolved per call by email. No grant on file means no
 * client, and every webex ref stays denied, the gate's default.
 */
export function createWebexUserAccessVerifier(
  clientFor: (userEmail: string) => Promise<Pick<WebexClient, 'isRoomMember'> | null>
): AccessVerifier {
  return {
    provider: 'webex',
    async verifyAccess(
      userEmail: string,
      refs: readonly SourceRef[],
      context?: VerifyContext
    ): Promise<Result<SourceRef[], 'VERIFICATION_FAILED'>> {
      const client = await clientFor(userEmail);
      if (!client) return ok([]);
      return createWebexAccessVerifier(client).verifyAccess(userEmail, refs, context);
    },
  };
}
