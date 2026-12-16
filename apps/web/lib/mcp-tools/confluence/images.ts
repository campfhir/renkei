/**
 * why: the attachments are looked up only when the Markdown or the body has
 * an image that names one. markdown.ts does the converting and holds the
 * rules.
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
 * invariant: a write is refused, with what to do, when an image names a file
 * that is not attached to the page or blog post `contentId`.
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
 * invariant: undefined when none of `bodies` shows an attached file, or when
 * the attachments cannot be read. The images then read as `[attachment: …]`;
 * a read is not refused over them.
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
