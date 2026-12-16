/**
 * security: a project's key is minted with the project, wrapped for each
 * person on it, and gone with it. The charter, the notes work and
 * charters are sent back with, and what done looks like are sealed under
 * it (lib/chat/chat-keys.ts has the rules every resource key follows).
 *
 * why: the key is the project owner's to mint, but a person is added by
 * whoever is at the keyboard, so their wrapping is made from that
 * person's own, with no need for the owner to be around.
 */

import type { ProjectRecord } from '@renkei/db';
import { delegateClient } from '@renkei/delegate-client';
import {
  cipherFor,
  createKey,
  deleteKey,
  revokeKey,
  shareKey,
  type KeyedResource,
} from '@/lib/chat/chat-keys';
import type { CipherUnavailable, ContentCipher } from '@/lib/chat/content-crypto';

type Keyed = Pick<ProjectRecord, 'id' | 'ownerSubject'>;

const resource = (project: Keyed): KeyedResource => ({
  id: project.id,
  ownerSubject: project.ownerSubject,
});

export function projectCipher(project: Keyed, viewerSubject: string): Promise<ContentCipher> {
  return cipherFor(
    'project',
    resource(project),
    viewerSubject,
    viewerSubject === project.ownerSubject ? 'owner' : 'grant'
  );
}

/** invariant: best effort. */
export async function createProjectKey(project: Keyed, memberSubjects: string[]): Promise<void> {
  if (!(await createKey('project', resource(project)))) return;
  for (const subject of memberSubjects) {
    if (subject !== project.ownerSubject) await shareKey('project', resource(project), subject);
  }
}

/**
 * invariant: the wrapping is made from that of whoever added them, and
 * from the owner's when that does not open. False leaves them to their
 * first read, which tries again.
 */
export async function shareProjectKey(
  project: Keyed,
  bySubject: string,
  toSubject: string
): Promise<boolean> {
  if (bySubject !== project.ownerSubject) {
    const shared = await delegateClient().shareResourceKey(
      { kind: 'project', resourceId: project.id },
      bySubject,
      toSubject
    );
    if (shared.ok) return true;
  }
  return shareKey('project', resource(project), toSubject);
}

/** security: a person taken off the project no longer holds its key. */
export const revokeProjectKey = (projectId: string, subject: string): Promise<void> =>
  revokeKey('project', projectId, subject);

export const deleteProjectKey = (projectId: string): Promise<void> =>
  deleteKey('project', projectId);

const LOCKED: Record<CipherUnavailable, string> = {
  delegation:
    'The charter and notes are locked until the person who started this project next signs in.',
  'not-enrolled':
    'The charter and notes are locked until you finish setting up your encryption key.',
  delegate: 'The charter and notes cannot be opened right now. Try again in a moment.',
  'no-key': 'The charter and notes cannot be opened: this project’s key is missing.',
};

export const lockedReason = (cipher: ContentCipher): string | null =>
  cipher.unavailable ? LOCKED[cipher.unavailable] : null;
