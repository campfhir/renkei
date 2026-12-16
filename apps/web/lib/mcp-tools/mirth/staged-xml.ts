/**
 * why: Mirth's write routes take the documents its Administrator exports (a
 * channel, an alert, a user, the server's settings), and those run to
 * hundreds of kilobytes. A model asked to retype one as a tool argument drops
 * or mangles part of it, and one asked to read it gets a clipped copy. So
 * every XML document crosses in the caller's sandbox scratch space: a read
 * tool stages the document Mirth answered and answers its file id, a write
 * tool takes the id of a staged file and the server sends its bytes. In
 * between the model changes the file with sandbox_run_python, by the edit
 * rather than by the document.
 *
 * invariant: one form for every document, whatever its size: there is no
 * inline XML argument beside this one.
 */

import { DEFAULT_MAX_FILE_BYTES } from '@renkei/connector-sandbox';
import { clientFailure, sbReadFile, sbWriteFile } from '@/lib/sandbox/service-client';
import type { MCPToolContext } from '../common';
import { targetOf } from '../sandbox/shared';
import { stagedFileLink } from '@/lib/sandbox/staged-file-link';

/**
 * why: the worker takes a 16 MB JSON request with the document a string
 * inside it; half of that leaves room for the escaping.
 */
export const MAX_XML_BYTES = 8 * 1_048_576;

const MAX_NAME_CHARS = 80;

export type XmlRead = { ok: true; xml: string; filename: string } | { ok: false; message: string };

export type XmlStaged =
  | { ok: true; fileId: string; filename: string; sizeBytes: number }
  | { ok: false; message: string };

export interface XmlFiles {
  read(fileId: string): Promise<XmlRead>;

  stage(name: string, xml: string): Promise<XmlStaged>;
  /** invariant: null when no link can be made. */
  link(fileId: string): string | null;
}

export const xmlArg = (name: string): string => `${name}FileId`;

/** invariant: a staged file's id, not a reference to anything in Mirth. */
export const isXmlArg = (arg: string): boolean => arg.endsWith('FileId');

/**
 * example: "ADT In" → "ADT In.xml", a name the scratch space accepts whatever
 * Mirth called the thing.
 */
export function xmlFilename(name: string): string {
  const safe = name
    .replace(/[^A-Za-z0-9 ._-]+/g, '-')
    .replace(/^[-. ]+|[-. ]+$/g, '')
    .slice(0, MAX_NAME_CHARS)
    .trim();
  return `${safe || 'mirth'}.xml`;
}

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

export function stagedLine(what: string, staged: Extract<XmlStaged, { ok: true }>): string {
  return (
    `${what} staged as "${staged.filename}" — file ${staged.fileId} — ${staged.sizeBytes} bytes. ` +
    'sandbox_run_python edits it and stages the result; give that file id to the tool that ' +
    'saves it. sandbox_read_file reads it as text.'
  );
}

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
