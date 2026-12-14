/**
 * The tools' side of images in a body: look up the page's attachments when
 * the Markdown or the body has an image that names one, then convert
 * (markdown.ts does the converting and holds the rules).
 */
import type { MCPToolContext } from '../common';
import type { ConfluenceAccess } from './client';
import { listAttachmentFiles } from './attachments';
import {
  attachmentImages,
  bodyHasAttachments,
  confluenceBodyToMarkdown,
  imagesNotAttached,
  markdownToConfluenceBody,
  notAttachedText,
  type ConfluenceBody,
} from './markdown';

export type ContentType = 'page' | 'blogpost';

const WHERE: Record<ContentType, string> = { page: 'page', blogpost: 'blog post' };

/**
 * Markdown -> a body for the page or blog post `contentId` (or a comment on
 * it), its images resolved against the files attached there. Refused, with
 * what to do, when an image names a file that is not attached.
 */
export async function bodyForWrite(
  context: MCPToolContext,
  access: ConfluenceAccess,
  contentType: ContentType,
  contentId: string,
  markdown: string
): Promise<ConfluenceBody | { error: string }> {
  if (attachmentImages(markdown).length === 0) return markdownToConfluenceBody(markdown);
  const files = await listAttachmentFiles(context, access, contentType, contentId);
  if ('error' in files) {
    return { error: `Nothing was saved: the attachments could not be read (${files.error}).` };
  }
  const missing = imagesNotAttached(markdown, files);
  if (missing.length > 0) {
    return { error: notAttachedText(missing, `${WHERE[contentType]} ${contentId}`) };
  }
  return markdownToConfluenceBody(markdown, files);
}

/**
 * The attachments' names by media file id, when any of `bodies` shows an
 * attached file; otherwise, or when they cannot be read, undefined and the
 * images read as `[attachment: …]` — a read is not refused over them.
 */
export async function fileNamesFor(
  context: MCPToolContext,
  access: ConfluenceAccess,
  contentType: ContentType,
  contentId: string,
  bodies: readonly unknown[]
): Promise<ReadonlyMap<string, string> | undefined> {
  if (!bodies.some(bodyHasAttachments)) return undefined;
  const files = await listAttachmentFiles(context, access, contentType, contentId);
  return 'error' in files ? undefined : files.byId;
}

/** A body read for a model, its attached images named. */
export async function bodyForRead(
  context: MCPToolContext,
  access: ConfluenceAccess,
  contentType: ContentType,
  contentId: string,
  body: unknown
): Promise<string> {
  const names = await fileNamesFor(context, access, contentType, contentId, [body]);
  return confluenceBodyToMarkdown(body, names);
}
