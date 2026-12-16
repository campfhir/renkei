/**
 * What a local code space's machine answers the code pane's tools
 * (`fs_tree`, `fs_create`, `fs_move`, `fs_delete`, `git_state`,
 * `git_diff`, `git_commit`, `git_push`; apps/cli/internal/tools/pagegit.go),
 * parsed into the shapes a repository's code pane routes answer, so the
 * same pane (code-pane.tsx, use-code-pane.ts, repo-tree.tsx) reads both.
 * Plain functions with no server import: the routes (pane.ts) and their
 * tests read them.
 */

import { asRecord, isRecord, isString } from '@renkei/guards';
import type { FilesRefusal } from './files-parse';

export interface TreeEntry {
  path: string;
  kind: 'file' | 'dir' | 'link' | 'other';
  sizeBytes: number | null;
  ignored: boolean;
}

export interface ChangedFile {
  path: string;
  added: number;
  deleted: number;
  status: 'modified' | 'untracked' | 'deleted';
}

/** Where the folder's repository stands; `repo` false is a folder with no git. */
export interface GitState {
  repo: boolean;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  origin: string | null;
  head: string | null;
  files: ChangedFile[];
}

export interface GitDiff {
  repo: boolean;
  branch: string;
  diff: string;
  files: ChangedFile[];
  truncated: boolean;
}

export interface Committed {
  branch: string;
  sha: string;
  subject: string;
}

export interface Pushed {
  branch: string;
  remoteBranch: string;
  forced: boolean;
  output: string;
}

function json(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function text(value: unknown): string {
  return isString(value) ? value : '';
}

/** A path as the machine names one: from the space folder, and never out of it. */
function folderPath(value: unknown): string | null {
  if (!isString(value) || value === '' || value.startsWith('/') || value.includes('\0'))
    return null;
  return value.split('/').some((part) => part === '' || part === '..') ? null : value;
}

function kindOf(value: unknown): TreeEntry['kind'] {
  return value === 'file' || value === 'dir' || value === 'link' ? value : 'other';
}

/** One folder's entries, each inside the folder asked for; others are left out. */
export function parseTree(answer: string, folder: string): TreeEntry[] | null {
  const body = json(answer);
  if (!body || !Array.isArray(body.entries)) return null;
  const prefix = folder ? `${folder}/` : '';
  const entries: TreeEntry[] = [];
  for (const raw of body.entries) {
    const entry = asRecord(raw);
    const path = folderPath(entry.path);
    if (!path || !path.startsWith(prefix) || path.slice(prefix.length).includes('/')) continue;
    entries.push({
      path,
      kind: kindOf(entry.kind),
      sizeBytes: typeof entry.sizeBytes === 'number' ? count(entry.sizeBytes) : null,
      ignored: entry.ignored === true,
    });
  }
  return entries;
}

function parseFiles(value: unknown): ChangedFile[] {
  if (!Array.isArray(value)) return [];
  const files: ChangedFile[] = [];
  for (const raw of value) {
    const file = asRecord(raw);
    const path = folderPath(file.path);
    if (!path) continue;
    files.push({
      path,
      added: count(file.added),
      deleted: count(file.deleted),
      status:
        file.status === 'untracked'
          ? 'untracked'
          : file.status === 'deleted'
            ? 'deleted'
            : 'modified',
    });
  }
  return files;
}

/**
 * A remote as it may be shown: a URL's password or token
 * (`https://ada:ghp_…@github.com/…`) is the machine's alone, and the
 * user before it goes with it.
 */
export function withoutSecret(remote: string): string {
  return remote.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*:[^@/]*@/i, '$1');
}

export function parseState(answer: string): GitState | null {
  const body = json(answer);
  if (!body || typeof body.repo !== 'boolean') return null;
  return {
    repo: body.repo,
    branch: text(body.branch),
    upstream: text(body.upstream) || null,
    ahead: count(body.ahead),
    behind: count(body.behind),
    origin: withoutSecret(text(body.origin)) || null,
    head: text(body.head) || null,
    files: body.repo ? parseFiles(body.files) : [],
  };
}

export function parseDiff(answer: string): GitDiff | null {
  const body = json(answer);
  if (!body || typeof body.repo !== 'boolean') return null;
  return {
    repo: body.repo,
    branch: text(body.branch),
    diff: text(body.diff),
    files: parseFiles(body.files),
    truncated: body.truncated === true,
  };
}

export function parseCommitted(answer: string): Committed | null {
  const body = json(answer);
  if (!body || !isString(body.sha) || !body.sha) return null;
  return { branch: text(body.branch), sha: body.sha, subject: text(body.subject) };
}

export function parsePushed(answer: string): Pushed | null {
  const body = json(answer);
  if (!body || !isString(body.remoteBranch)) return null;
  return {
    branch: text(body.branch),
    remoteBranch: body.remoteBranch,
    forced: body.forced === true,
    output: text(body.output),
  };
}

export function parseMade(answer: string): { path: string; kind: 'file' | 'dir' } | null {
  const body = json(answer);
  const path = body ? folderPath(body.path) : null;
  if (!body || !path || body.created !== true) return null;
  return { path, kind: body.kind === 'dir' ? 'dir' : 'file' };
}

export function parseMoved(answer: string): { from: string; to: string } | null {
  const body = json(answer);
  const from = body ? folderPath(body.from) : null;
  const to = body ? folderPath(body.to) : null;
  return from && to ? { from, to } : null;
}

export function parseDeleted(answer: string): { path: string } | null {
  const body = json(answer);
  const path = body ? folderPath(body.path) : null;
  return path && body?.deleted === true ? { path } : null;
}

/**
 * A refused pane call, in the CLI's words: something already there, nothing
 * there, a file changed since it was read — or a CLI too old to know the
 * tool at all, which says so in plain text.
 */
export function parsePaneRefusal(answer: string): FilesRefusal {
  const body = json(answer);
  if (!body) {
    if (/does not know the tool/.test(answer)) {
      return {
        status: 501,
        code: 'outdated',
        message:
          'Your machine’s Renkei CLI is too old for the code pane. Update it (renkei update) and start it again.',
      };
    }
    return { status: 422, code: 'refused', message: answer || 'Your machine refused that.' };
  }
  const message = isString(body.error) ? body.error : 'Your machine refused that.';
  if (body.conflict === true) return { status: 409, code: 'conflict', message };
  if (body.exists === true) return { status: 409, code: 'exists', message };
  if (body.missing === true) return { status: 404, code: 'not-found', message };
  return { status: 422, code: 'refused', message };
}
