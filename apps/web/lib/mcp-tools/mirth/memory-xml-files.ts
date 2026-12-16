/**
 * why: for the suites that drive the Mirth tools without a sandbox worker.
 * Files are read back as staged-xml.ts reads a real one.
 */

import { MAX_XML_BYTES, xmlFilename, xmlOf, type XmlFiles } from './staged-xml';

export interface MemoryXmlFiles extends XmlFiles {
  put(fileId: string, filename: string, content: string): void;

  files: Map<string, { filename: string; content: string }>;
}

export function memoryXmlFiles(): MemoryXmlFiles {
  const files = new Map<string, { filename: string; content: string }>();
  return {
    files,
    link(fileId) {
      return `https://renkei.example/api/sandbox/files/${fileId}`;
    },
    put(fileId, filename, content) {
      files.set(fileId, { filename, content });
    },
    async read(fileId) {
      const file = files.get(fileId);
      if (!file) return { ok: false, message: 'No staged file has that id.' };
      return xmlOf(new TextEncoder().encode(file.content), file.filename, MAX_XML_BYTES);
    },
    async stage(name, xml) {
      const fileId = `file-${files.size + 1}`;
      const filename = xmlFilename(name);
      files.set(fileId, { filename, content: xml });
      return { ok: true, fileId, filename, sizeBytes: new TextEncoder().encode(xml).byteLength };
    },
  };
}
