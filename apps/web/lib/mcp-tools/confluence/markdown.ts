/**
 * why: Confluence's v2 API takes and returns the same Atlassian Document
 * Format Jira's REST v3 API uses, so this reuses ../jira/markdown and
 * ../jira/adf instead of keeping a second converter. ADF was chosen over
 * `storage`, Confluence's XHTML dialect with `ac:`/`ri:` macro namespaces,
 * because its schema is better specified and a Markdown document renders
 * without hand-written macro markup.
 *
 * vendor: `body.atlas_doc_format.value` wants the ADF document as a JSON
 * string, where Jira embeds the object. ADF points at an attachment by its
 * media file id, which the model never sees, so the tools look the names up
 * (attachments.ts, listAttachmentFiles) and hand the map in. Reading turns the
 * ids back into names, so a page read and written back keeps its pictures.
 */

import { markdownToAdf, imageSources, isBlankMarkdown, type AdfMediaAttrs } from '../jira/markdown';
import { adfToMarkdown, type AdfNode } from '../jira/adf';
import { rec } from './client';

export { isBlankMarkdown };

export interface ConfluenceBody {
  representation: 'atlas_doc_format';
  value: string;
}

export interface AttachedFiles {
  /**
   * invariant: the page or blog post the files hang off, which names their
   * media collection.
   */
  contentId: string;
  /** invariant: file name -> media file id. */
  byName: ReadonlyMap<string, string>;
}

const URL_IMAGE = /^https?:\/\//i;

/**
 * invariant: without `files`, an image that is not a URL is written as a link
 * to its src; callers check imagesNotAttached first.
 */
export function markdownToConfluenceBody(markdown: string, files?: AttachedFiles): ConfluenceBody {
  const document = markdownToAdf(markdown, { image: (src) => mediaFor(src, files) });
  return { representation: 'atlas_doc_format', value: JSON.stringify(document) };
}

/** invariant: empty means no lookup is needed before writing. */
export function attachmentImages(markdown: string): string[] {
  return imageSources(markdown).filter((src) => !URL_IMAGE.test(src));
}

/** why: an attachment image `files` does not hold would be lost on write. */
export function imagesNotAttached(markdown: string, files: AttachedFiles): string[] {
  return attachmentImages(markdown).filter((src) => fileIdOf(src, files) === null);
}

export function notAttachedText(missing: readonly string[], where: string): string {
  const names = missing.map((name) => `"${name}"`).join(', ');
  return (
    `Nothing was saved: ${names} ${missing.length === 1 ? 'is' : 'are'} not attached to ${where}. ` +
    'Upload each with confluence_request_attachment_upload first, then send the same Markdown ' +
    'again. An image by URL needs its full https:// address.'
  );
}

/** why: a page that does not exist yet has no attachments. */
export function imagesOnCreateText(kind: 'page' | 'blog post'): string {
  return (
    `Nothing was created: a new ${kind} has no attachments yet, so its images cannot be ` +
    `shown. Create the ${kind} without them, upload each image to its id with ` +
    `confluence_request_attachment_upload, then add them with the update tool.`
  );
}

function mediaFor(src: string, files: AttachedFiles | undefined): AdfMediaAttrs | null {
  if (URL_IMAGE.test(src)) return { type: 'external', url: src };
  if (!files) return null;
  const id = fileIdOf(src, files);
  return id === null ? null : { type: 'file', id, collection: `contentId-${files.contentId}` };
}

function fileIdOf(src: string, files: AttachedFiles): string | null {
  const bare = src.replace(/^\.\//, '');
  let decoded = bare;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    // why: not encoded; the name stands as written.
  }
  return files.byName.get(bare) ?? files.byName.get(decoded) ?? null;
}

/**
 * vendor: Confluence nests the ADF document's JSON string under
 * `body.atlas_doc_format.value` when asked with
 * `body-format=atlas_doc_format`.
 *
 * invariant: anything else (another representation, or no field) renders as
 * empty rather than throwing, as adfToMarkdown does. `fileNames` is media file
 * id -> file name and turns each attached image into `![alt](name)`, the form
 * the writer reads back; without it, or for a file it does not hold, an image
 * reads as `[attachment: …]`.
 */
export function confluenceBodyToMarkdown(
  body: unknown,
  fileNames?: ReadonlyMap<string, string>
): string {
  const parsed = parseBody(body);
  if (parsed === null) return '';
  return adfToMarkdown(fileNames ? nameAttachments(parsed, fileNames) : parsed);
}

/** why: a body that shows no attached file needs no lookup of names. */
export function bodyHasAttachments(body: unknown): boolean {
  const parsed = parseBody(body);
  const walk = (node: unknown): boolean => {
    const record = rec(node);
    if (record.type === 'media' && rec(record.attrs).type === 'file') return true;
    return Array.isArray(record.content) && record.content.some(walk);
  };
  return parsed !== null && walk(parsed);
}

function parseBody(body: unknown): unknown {
  const value = rec(rec(body).atlas_doc_format).value;
  if (typeof value !== 'string' || !value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/**
 * why: an image by URL whose url is the file's name is the shape adfToMarkdown
 * renders as `![alt](url)`.
 */
function nameAttachments(node: unknown, fileNames: ReadonlyMap<string, string>): AdfNode {
  const record: AdfNode = rec(node);
  const attrs = rec(record.attrs);
  if (record.type === 'media' && attrs.type === 'file' && typeof attrs.id === 'string') {
    const name = fileNames.get(attrs.id);
    if (name) {
      return {
        ...record,
        attrs: { type: 'external', url: name, ...(attrs.alt ? { alt: attrs.alt } : {}) },
      };
    }
  }
  return Array.isArray(record.content)
    ? { ...record, content: record.content.map((child) => nameAttachments(child, fileNames)) }
    : record;
}
