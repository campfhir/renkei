/**
 * Who is shown a network share's file the knowledge index proposed
 * (provider `fileshare`).
 *
 * The index holds the names of the files any connected account could
 * list (apps/worker/src/health/share-index.ts), which is more than one
 * person may see. So an entry is shown to a person only when the share
 * itself, asked on their own account, says the file is there for them: a
 * person with no connection to the share, an account the file server
 * refuses, and a file that has gone are all denied. A share that does not
 * answer denies too.
 */

import type { AccessVerifier, SourceRef } from '@renkei/gates';
import { ok } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { fsStatEntry } from '@renkei/fileshares-client';
import { SHARE_KNOWLEDGE_PROVIDER } from '@renkei/knowledge';
import { isUuid } from '@/lib/uuid';

/** Shares asked at once: each is a round trip to a file server. */
const AT_ONCE = 6;

/** A chunk's ref without its `#0001`: a path may hold a `#` of its own, so only that ending goes. */
function objectRef(refId: string): string {
  return refId.replace(/#\d{4}$/, '');
}

/** A ref is the share's id, a colon, and the file's path. */
export function shareFileOf(refId: string): { shareId: string; path: string } | null {
  const at = refId.indexOf(':');
  if (at <= 0) return null;
  const shareId = refId.slice(0, at);
  const path = refId.slice(at + 1);
  return isUuid(shareId) && path.startsWith('/') ? { shareId, path } : null;
}

export function createShareAccessVerifier(
  subjectOf: (userEmail: string) => Promise<string | null>
): AccessVerifier {
  return {
    provider: SHARE_KNOWLEDGE_PROVIDER,
    async verifyAccess(
      userEmail: string,
      refs: readonly SourceRef[]
    ): Promise<Result<SourceRef[], 'VERIFICATION_FAILED'>> {
      const refIds = [...new Set(refs.map((ref) => objectRef(ref.refId)))];
      const files = refIds.flatMap((refId) => {
        const file = shareFileOf(refId);
        return file ? [{ refId, ...file }] : [];
      });
      if (files.length === 0) return ok([]);
      const subject = await subjectOf(userEmail);
      if (!subject) return ok([]);

      const visible = new Set<string>();
      for (let at = 0; at < files.length; at += AT_ONCE) {
        await Promise.all(
          files.slice(at, at + AT_ONCE).map(async (file) => {
            const stat = await fsStatEntry({ shareId: file.shareId, subject }, file.path);
            if (stat.ok && stat.val.kind === 'file') visible.add(file.refId);
          })
        );
      }
      return ok(
        refs
          .filter((ref) => visible.has(objectRef(ref.refId)))
          .map((ref) => ({ provider: ref.provider, refId: ref.refId }))
      );
    },
  };
}
