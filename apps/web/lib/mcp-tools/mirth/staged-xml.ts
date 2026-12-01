/**
 * XML to and from Mirth goes by staged file, never through the model.
 *
 * Mirth's write routes take the documents its Administrator exports — a
 * channel, an alert, a user, the server's settings — and those run to
 * hundreds of kilobytes. A model asked to retype one as a tool argument
 * drops or mangles part of it, and one asked to read it gets a clipped
 * copy. So every XML document crosses in the caller's sandbox scratch
 * space instead: a read tool stages the document Mirth answered and
 * answers its file id; a write tool takes the id of a staged file and the
 * server sends its bytes. In between the model changes the file with
 * sandbox_run_python, by the edit rather than by the document.
 *
 * One form for every document, whatever its size: there is no inline XML
 * argument beside this one.
 */

import { DEFAULT_MAX_FILE_BYTES } from '@renkei/connector-sandbox';
import { clientFailure, sbReadFile, sbWriteFile } from '@/lib/sandbox/service-client';
import type { MCPToolContext } from '../common';
import { targetOf } from '../sandbox/shared';
import { stagedFileLink } from '@/lib/sandbox/staged-file-link';

/**
 * The largest document sent to Mirth. The worker takes a 16 MB JSON
 * request with the document a string inside it; half of that leaves room
 * for the escaping.
 */
export const MAX_XML_BYTES = 8 * 1_048_576;

const MAX_NAME_CHARS = 80;

export type XmlRead = { ok: true; xml: string; filename: string } | { ok: false; message: string };

export type XmlStaged =
  | { ok: true; fileId: string; filename: string; sizeBytes: number }
  | { ok: false; message: string };

/** The scratch space, as the Mirth tools use it. */
export interface XmlFiles {
  /** The document in a staged file, checked to be one. */
  read(fileId: string): Promise<XmlRead>;
  /** Stage a document Mirth answered, under a name made from `name`. */
  stage(name: string, xml: string): Promise<XmlStaged>;
  /** Where the person opens a staged file in their browser; null when no link can be made. */
  link(fileId: string): string | null;
}

/** The argument that carries a document named `name` in a spec: its staged file's id. */
export const xmlArg = (name: string): string => `${name}FileId`;

/** Whether an argument is one of those: a staged file's id, not a reference to anything in Mirth. */
export const isXmlArg = (arg: string): boolean => arg.endsWith('FileId');

/** "ADT In" → "ADT In.xml": a name the scratch space accepts, whatever Mirth called the thing. */
export function xmlFilename(name: string): string {
  const safe = name
    .replace(/[^A-Za-z0-9 ._-]+/g, '-')
    .replace(/^[-. ]+|[-. ]+$/g, '')
    .slice(0, MAX_NAME_CHARS)
    .trim();
  return `${safe || 'mirth'}.xml`;
}

/** A staged file's bytes as the XML document they should be. */
export function xmlOf(bytes: Uint8Array, filename: string, maxBytes: number): XmlRead {
  if (bytes.byteLength === 0) return { ok: false, message: `"${filename}" is empty.` };
  if (bytes.byteLength > maxBytes) {
    return {
      ok: false,
      message: `"${filename}" is ${bytes.byteLength} bytes, over the ${maxBytes}-byte limit for a document sent to Mirth.`,
    };
  }
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, message: `"${filename}" is not UTF-8 text.` };
  }
  const xml = decoded.trim();
  if (!xml.startsWith('<')) {
    return { ok: false, message: `"${filename}" is not an XML document.` };
  }
  return { ok: true, xml, filename };
}

/** What a read tool answers once the document is staged. */
export function stagedLine(what: string, staged: Extract<XmlStaged, { ok: true }>): string {
  return (
    `${what} staged as "${staged.filename}" — file ${staged.fileId} — ${staged.sizeBytes} bytes. ` +
    'sandbox_run_python edits it and stages the result; give that file id to the tool that ' +
    'saves it. sandbox_read_file reads it as text.'
  );
}

/** The caller's own scratch space. */
export function sandboxXmlFiles(context: MCPToolContext): XmlFiles {
  return {
    link(fileId) {
      return stagedFileLink(context.origin, fileId, {
        ...(context.sandboxScope ? { scope: context.sandboxScope } : {}),
        ...(context.agent ? { agentId: context.agent.agentId } : {}),
      });
    },
    async read(fileId) {
      const target = targetOf(context);
      if (typeof target === 'string') return { ok: false, message: target };
      const read = await sbReadFile(target, fileId);
      if (!read.ok) return { ok: false, message: clientFailure(read.err).message };
      const limit = Math.min(context.maxAttachmentBytes ?? DEFAULT_MAX_FILE_BYTES, MAX_XML_BYTES);
      return xmlOf(read.val.bytes, read.val.filename, limit);
    },
    async stage(name, xml) {
      const target = targetOf(context);
      if (typeof target === 'string') return { ok: false, message: target };
      const written = await sbWriteFile(
        target,
        { filename: xmlFilename(name), contentType: 'application/xml', source: 'mirth' },
        new TextEncoder().encode(xml)
      );
      if (!written.ok) return { ok: false, message: clientFailure(written.err).message };
      return {
        ok: true,
        fileId: written.val.id,
        filename: written.val.filename,
        sizeBytes: written.val.sizeBytes,
      };
    },
  };
}
