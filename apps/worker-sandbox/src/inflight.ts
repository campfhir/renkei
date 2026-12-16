/**
 * why: a worker that throws or is asked to stop says so. One killed
 * outright (the machine out of memory, a crash in native code) says
 * nothing: its log simply starts again. The first deployment at scale had
 * exactly that, an instance restarting every time one space was used, with
 * no line to say why. So each request is noted in a file as it begins and
 * struck as it ends, and a start that finds requests still in it warns,
 * once, which were under way.
 *
 * invariant: a request's beginning is written synchronously, before it is
 * handled, because a request that kills the process at once must already
 * be on disk. Its end is written when convenient. A clean stop leaves the
 * file empty. The file is `<data>/instances/<instance id>.inflight.json`,
 * this instance's own.
 *
 * security: the note holds a request's verb, who it is for, and the
 * checkout and path it names, never a command's or a cell's text.
 */

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord } from '@renkei/guards';

export interface InflightEntry {
  /** invariant: the verb as the URL names it, `workspaces/kernel/execute`. */
  op: string;

  subject: string | null;
  /** invariant: where it points (a checkout's id, a path); null when the request does not say. */
  detail: string | null;
  /** invariant: when it began, ISO. */
  at: string;
}

/** why: one per keystroke, too many to note, and never the cause. */
const UNNOTED = new Set(['workspaces/lsp/send']);
const DETAIL_MAX = 200;

export function detailOf(body: Record<string, unknown>): string | null {
  // security: where it points, never what it carries. A command's text, a
  // cell's code and a URL's query can hold a secret, and this goes to disk
  // and to the log.
  const parts: string[] = [];
  for (const key of ['id', 'path', 'glob', 'name']) {
    const value = body[key];
    if (typeof value === 'string' && value) parts.push(`${key}: ${value.slice(0, DETAIL_MAX)}`);
  }
  return parts.length > 0 ? parts.join(', ') : null;
}

let temporaries = 0;

/**
 * why: the new note is written here in full and then renamed over the
 * note, so a reader (this run's test, or the next run after a death
 * mid-write) sees the old note or the new one, never a file emptied by a
 * write still under way. Each write has its own name, so a write begun
 * while another is under way cannot clobber it.
 */
function temporaryFor(file: string): string {
  temporaries += 1;
  return `${file}.${process.pid}.${temporaries}.tmp`;
}

function replaceSync(file: string, content: string): void {
  const temporary = temporaryFor(file);
  try {
    writeFileSync(temporary, content);
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

async function replace(file: string, content: string): Promise<void> {
  const temporary = temporaryFor(file);
  try {
    await writeFile(temporary, content);
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export class Inflight {
  private readonly entries = new Map<number, InflightEntry>();
  private nextId = 1;
  private writing: Promise<void> | null = null;
  private stale = false;

  constructor(private readonly file: string | null) {}

  begin(op: string, subject: string, body: Record<string, unknown>): () => void {
    if (!this.file || UNNOTED.has(op)) return () => undefined;
    const id = this.nextId++;
    this.entries.set(id, {
      op,
      subject: subject || null,
      detail: detailOf(body),
      at: new Date().toISOString(),
    });
    // why: before it is handled, so if this is the request that ends the
    // process, it is already written down.
    try {
      replaceSync(this.file, this.serialized());
    } catch {
      // why: a disk that cannot be written is no reason to refuse the request.
    }
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.entries.delete(id);
      this.persistSoon();
    };
  }

  current(): InflightEntry[] {
    return [...this.entries.values()];
  }

  private serialized(): string {
    return JSON.stringify(this.current());
  }

  /** invariant: one write at a time; an end is written when the last write is done, the latest state winning. */
  private persistSoon(): void {
    const file = this.file;
    if (!file) return;
    if (this.writing) {
      this.stale = true;
      return;
    }
    this.writing = replace(file, this.serialized())
      .catch(() => undefined)
      .then(() => {
        this.writing = null;
        if (this.stale) {
          this.stale = false;
          this.persistSoon();
        }
      });
  }

  async settled(): Promise<void> {
    while (this.writing) await this.writing;
  }

  /** invariant: after a clean stop the note is empty, so the next start has nothing to report. */
  clear(): void {
    this.entries.clear();
    if (!this.file) return;
    try {
      replaceSync(this.file, '[]');
    } catch {
      // why: nothing to add; a stop goes on whether or not the note was cleared.
    }
  }
}

/** invariant: null when the directory cannot be made. */
export function inflightFile(dataRoot: string, instance: string): string | null {
  const directory = join(dataRoot, 'instances');
  try {
    mkdirSync(directory, { recursive: true });
  } catch {
    return null;
  }
  // security: an instance's name is a hostname; nothing in it may leave the directory.
  return join(directory, `${instance.replace(/[^A-Za-z0-9._-]/g, '_')}.inflight.json`);
}

/**
 * invariant: reading the note clears it for this run. Empty after a clean
 * stop, a first start, or a note that cannot be read.
 */
export function takePreviousInflight(file: string | null): InflightEntry[] {
  if (!file) return [];
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  try {
    replaceSync(file, '[]');
  } catch {
    // why: reported again next start, then; better twice than not at all.
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const entries: InflightEntry[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.op !== 'string') continue;
    entries.push({
      op: entry.op,
      subject: typeof entry.subject === 'string' ? entry.subject : null,
      detail: typeof entry.detail === 'string' ? entry.detail : null,
      at: typeof entry.at === 'string' ? entry.at : '',
    });
  }
  return entries;
}

export function describeInflight(entry: InflightEntry): string {
  const who = entry.subject ? ` for ${entry.subject}` : '';
  const what = entry.detail ? ` (${entry.detail})` : '';
  const since = entry.at ? ` since ${entry.at}` : '';
  return `${entry.op}${who}${what}${since}`;
}
