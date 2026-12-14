/**
 * Markdown <-> Confluence page/blogpost/comment body.
 *
 * Confluence's v2 API accepts (and returns) the SAME Atlassian Document
 * Format Jira's REST v3 API uses for descriptions and comments — so this
 * reuses ../jira/markdown and ../jira/adf directly rather than maintaining
 * a second converter. ADF was chosen over Confluence's other body
 * representation, `storage` (an XHTML dialect with `ac:`/`ri:` macro
 * namespaces), because it's the better-specified schema and doesn't
 * require hand-rolling macro markup to get a Markdown document to render
 * correctly.
 *
 * Two things are added here. Confluence's `body.atlas_doc_format.value`
 * wants the ADF document as a JSON *string*, where Jira embeds the object.
 * And images: `![alt](diagram.png)` shows the file attached to the page
 * under that name, `![alt](https://…)` an image by URL. ADF points at an
 * attachment by its media file id, which the model never sees, so the
 * tools look the names up (attachments.ts, listAttachmentFiles) and hand
 * the map in; reading turns the ids back into names, so a page read and
 * written back keeps its pictures.
 */

import { markdownToAdf, imageSources, isBlankMarkdown, type AdfMediaAttrs } from '../jira/markdown';
import { adfToMarkdown, type AdfNode } from '../jira/adf';
import { rec } from './client';

export { isBlankMarkdown };

export interface ConfluenceBody {
  representation: 'atlas_doc_format';
  value: string;
}

/** The files attached to one page or blog post, both ways round. */
export interface AttachedFiles {
  /** The page or blog post they hang off: their media collection. */
  contentId: string;
  /** File name -> media file id. */
  byName: ReadonlyMap<string, string>;
}

const URL_IMAGE = /^https?:\/\//i;

/**
 * Markdown -> the body payload Confluence's create/update page & comment
 * APIs expect. Without `files`, an image that is not a URL is written as a
 * link to its src; callers check imagesNotAttached first.
 */
export function markdownToConfluenceBody(markdown: string, files?: AttachedFiles): ConfluenceBody {
  const document = markdownToAdf(markdown, { image: (src) => mediaFor(src, files) });
  return { representation: 'atlas_doc_format', value: JSON.stringify(document) };
}

/**
 * The images in the Markdown that name an attachment rather than a URL —
 * what a tool must look up before writing. Empty means no lookup is needed.
 */
export function attachmentImages(markdown: string): string[] {
  return imageSources(markdown).filter((src) => !URL_IMAGE.test(src));
}

/** The attachment images `files` does not hold: each would be lost. */
export function imagesNotAttached(markdown: string, files: AttachedFiles): string[] {
  return attachmentImages(markdown).filter((src) => fileIdOf(src, files) === null);
}

/** What a write refused for unattached images says, so the model can act. */
export function notAttachedText(missing: readonly string[], where: string): string {
  const names = missing.map((name) => `"${name}"`).join(', ');
  return (
    `Nothing was saved: ${names} ${missing.length === 1 ? 'is' : 'are'} not attached to ${where}. ` +
    'Upload each with confluence_request_attachment_upload first, then send the same Markdown ' +
    'again. An image by URL needs its full https:// address.'
  );
}

/** Refused on create: a page that does not exist yet has no attachments. */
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

/** A src as written, or URL-encoded, or after a `./`, names a file. */
function fileIdOf(src: string, files: AttachedFiles): string | null {
  const bare = src.replace(/^\.\//, '');
  let decoded = bare;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    // not encoded; the name stands as written
  }
  return files.byName.get(bare) ?? files.byName.get(decoded) ?? null;
}

/**
 * A Confluence resource's `body` field (requested with
 * `body-format=atlas_doc_format`) -> Markdown. Confluence nests the ADF
 * document's JSON string under `body.atlas_doc_format.value`; anything
 * else (a different representation was returned, or the field is absent)
 * renders as empty rather than throwing — same fail-safe posture as
 * adfToMarkdown itself.
 *
 * `fileNames` (media file id -> file name) turns each attached image into
 * `![alt](name)`, the form the writer reads back; without it, or for a
 * file it does not hold, an image reads as `[attachment: …]`.
 */
export function confluenceBodyToMarkdown(
  body: unknown,
  fileNames?: ReadonlyMap<string, string>
): string {
  const parsed = parseBody(body);
  if (parsed === null) return '';
  return adfToMarkdown(fileNames ? nameAttachments(parsed, fileNames) : parsed);
}

/** Whether the body shows any attached file: worth looking the names up. */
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
 * Rewrites each attached file the map names as an image by URL whose url is
 * the file's name — the shape adfToMarkdown renders as `![alt](url)`.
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
