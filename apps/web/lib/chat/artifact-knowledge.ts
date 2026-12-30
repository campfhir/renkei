/**
 * Who is shown a file the knowledge index proposed (provider `artifact`).
 *
 * The index holds a file's name and digest under its owner
 * (apps/worker/src/health/file-index.ts), and a search proposes a person
 * the files it has under them and the ones shared with them
 * (memberScopesFor). Whether they are shown one is asked of the file
 * itself, as it is now: it is theirs, or it is shared with them. An entry
 * whose file is gone, or was handed to someone else since, is denied here
 * until the sweep catches up.
 *
 * A member of a space or a reader of a chat that holds a file reads it
 * there; the index does not propose it to them.
 */

import type { AccessVerifier, SourceRef } from '@renkei/gates';
import { ok } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { getDataStore } from '@renkei/db';
import { FILE_KNOWLEDGE_PROVIDER } from '@renkei/knowledge';
import { isUuid } from '@/lib/uuid';
import { activeGrant } from './access';

export function createFileAccessVerifier(
  subjectOf: (userEmail: string) => Promise<string | null>
): AccessVerifier {
  return {
    provider: FILE_KNOWLEDGE_PROVIDER,
    async verifyAccess(
      userEmail: string,
      refs: readonly SourceRef[]
    ): Promise<Result<SourceRef[], 'VERIFICATION_FAILED'>> {
      const ids = [...new Set(refs.map((ref) => ref.refId).filter(isUuid))];
      if (ids.length === 0) return ok([]);
      const subject = await subjectOf(userEmail);
      if (!subject) return ok([]);

      const visible = new Set<string>();
      for (const file of await getDataStore().artifacts.getMany(ids)) {
        const theirs = file.ownerSubject === subject;
        if (theirs || (await activeGrant('artifact', file.id, subject))) visible.add(file.id);
      }
      return ok(
        refs
          .filter((ref) => visible.has(ref.refId))
          .map((ref) => ({ provider: ref.provider, refId: ref.refId }))
      );
    },
  };
}
