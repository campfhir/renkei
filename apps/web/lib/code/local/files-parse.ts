/**
 * The shapes of a local code space's files as the CLI answers its page
 * tools (`fs_list`, `fs_read`, `fs_write`), and their parsers: plain
 * functions with no server import, read by the routes (files.ts) and by
 * the Files tab in the browser alike.
 */

import { asRecord, isRecord, isString } from '@renkei/guards';

export interface FileEntry {
  name: string;
  kind: 'file' | 'dir' | 'link' | 'other';
  size: number;
}

export interface FileRead {
  content: string;
  sha256: string;
  size: number;
  binary: boolean;
  tooLarge: boolean;
}

export interface FileWritten {
  sha256: string;
  size: number;
}

export type FilesRefusal = {
  status: number;
  code:
    | 'machine-offline'
    | 'not-found'
    | 'refused'
    | 'conflict'
    | 'key'
    | 'invalid'
    | 'exists'
    | 'outdated';
  message: string;
};

export type FilesAnswer<T> = { ok: true; val: T } | { ok: false; err: FilesRefusal };

function kindOf(value: unknown): FileEntry['kind'] {
  return value === 'file' || value === 'dir' || value === 'link' ? value : 'other';
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function json(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** A folder as the CLI listed it; entries it did not shape as one are left out. */
export function parseListing(text: string): FileEntry[] | null {
  const body = json(text);
  if (!body || !Array.isArray(body.entries)) return null;
  const entries: FileEntry[] = [];
  for (const raw of body.entries) {
    const entry = asRecord(raw);
    if (!isString(entry.name) || entry.name === '' || entry.name.includes('/')) continue;
    entries.push({ name: entry.name, kind: kindOf(entry.kind), size: number(entry.size) });
  }
  return entries;
}

export function parseFile(text: string): FileRead | null {
  const body = json(text);
  if (!body) return null;
  return {
    content: isString(body.content) ? body.content : '',
    sha256: isString(body.sha256) ? body.sha256 : '',
    size: number(body.size),
    binary: body.binary === true,
    tooLarge: body.tooLarge === true,
  };
}

export function parseWritten(text: string): FileWritten | null {
  const body = json(text);
  if (!body || !isString(body.sha256)) return null;
  return { sha256: body.sha256, size: number(body.size) };
}

/** What a refused call says, in the CLI's words when it gave them. */
export function parseRefusal(text: string): FilesRefusal {
  const body = json(text);
  const message = body && isString(body.error) ? body.error : text || 'Your machine refused that.';
  return body?.conflict === true
    ? { status: 409, code: 'conflict', message }
    : { status: 422, code: 'refused', message };
}
