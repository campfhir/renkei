/**
 * Comments on a file, pinned to a part of it — a slide, a paragraph, a
 * sheet — or to the file as a whole (migration 265). Anyone who may open
 * the file may comment on it and settle a comment; a comment is taken
 * back by whoever wrote it, or by the file's owner. The words are sealed
 * under the file's own key. When an edit renames parts, the comments
 * follow (artifact-edit.ts).
 */

import { getDataStore } from '@renkei/db';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { ArtifactAccess } from './artifact-access';

export const MAX_COMMENT_CHARS = 4_000;

export interface ArtifactCommentView {
  id: string;
  /** The part it is pinned to; null for the file as a whole. */
  partId: string | null;
  /** What the part was called when the comment was made. */
  anchor: string;
  body: string;
  /** Null when the viewer wrote it. */
  authorName: string | null;
  mine: boolean;
  resolved: boolean;
  createdAt: string;
}

export type CommentError = 'INVALID' | 'CONTENT_KEY' | 'NOT_FOUND';

/** Oldest first. */
export async function listArtifactComments(
  viewerSubject: string,
  access: ArtifactAccess
): Promise<ArtifactCommentView[]> {
  const store = getDataStore();
  const comments = await store.artifacts.listComments(access.row.id);
  const others = [
    ...new Set(
      comments.map((comment) => comment.authorSubject).filter((who) => who !== viewerSubject)
    ),
  ];
  const identities = others.length > 0 ? await store.identities.listBySubjects(others) : [];
  const names = new Map(
    identities.map((identity) => [identity.subject, identity.displayName ?? identity.email ?? ''])
  );
  return comments.map((comment) => ({
    id: comment.id,
    partId: comment.partId,
    anchor: comment.anchor,
    body: access.cipher.open(comment.body),
    authorName:
      comment.authorSubject === viewerSubject
        ? null
        : names.get(comment.authorSubject) || 'Someone',
    mine: comment.authorSubject === viewerSubject,
    resolved: comment.resolvedAt !== null,
    createdAt: comment.createdAt.toISOString(),
  }));
}

export async function addArtifactComment(input: {
  access: ArtifactAccess;
  authorSubject: string;
  partId: string | null;
  anchor: string;
  body: string;
}): Promise<Result<{ id: string }, CommentError>> {
  const body = input.body.trim();
  const anchor = input.anchor.trim().slice(0, 200);
  if (body === '' || body.length > MAX_COMMENT_CHARS || anchor === '') return err('INVALID');
  if (input.partId !== null && (input.partId === '' || input.partId.length > 200)) {
    return err('INVALID');
  }
  const sealed = input.access.cipher.seal(body);
  if (!sealed.ok) return err('CONTENT_KEY');
  const added = await getDataStore().artifacts.addComment({
    artifactId: input.access.row.id,
    partId: input.partId,
    anchor,
    authorSubject: input.authorSubject,
    body: sealed.val,
  });
  return ok({ id: added.id });
}

/** Settles a comment, or opens it again. */
export async function resolveArtifactComment(input: {
  access: ArtifactAccess;
  id: string;
  resolved: boolean;
  now: Date;
}): Promise<Result<true, CommentError>> {
  const done = await getDataStore().artifacts.resolveComment({
    artifactId: input.access.row.id,
    id: input.id,
    resolvedAt: input.resolved ? input.now : null,
  });
  return done ? ok(true) : err('NOT_FOUND');
}

/** The author takes their own comment back; the file's owner, anyone's. */
export async function deleteArtifactComment(input: {
  access: ArtifactAccess;
  subject: string;
  id: string;
}): Promise<Result<true, CommentError>> {
  const done = await getDataStore().artifacts.deleteComment({
    artifactId: input.access.row.id,
    id: input.id,
    ...(input.access.role === 'owner' ? {} : { authorSubject: input.subject }),
  });
  return done ? ok(true) : err('NOT_FOUND');
}
