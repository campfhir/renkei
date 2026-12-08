/**
 * The file tools, run in the project folder: list, find, search, read,
 * write, edit, delete, move. Each answers the text the model reads, in
 * the form the same tools answer in a code project on the sandbox, so the
 * model works one way wherever the files are.
 */

import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, matchesGlob, sep } from 'node:path';
import { resolveInside } from './paths';
import { bytes, done, failed, messageOf, num, str, type ToolAnswer } from './result';
import { runProcess } from './run';

export const FIND_MAX_RESULTS = 500;
export const GREP_MAX_MATCHES = 200;
export const READ_DEFAULT_CHARS = 60_000;
export const READ_MAX_CHARS = 200_000;
export const WRITE_MAX_CHARS = 1_000_000;
/** A file larger than this is not searched by the built-in search. */
const GREP_FILE_MAX_BYTES = 2_000_000;
/** Never listed by the built-in walk: what a project's tree is not. */
const SKIPPED_DIRS = new Set(['.git', 'node_modules']);

type Input = Record<string, unknown>;

export async function ls(root: string, input: Input): Promise<ToolAnswer> {
  const at = resolveInside(root, str(input.path));
  if (!at.ok) return failed(at.message);
  const entries = await readdir(at.absolute, { withFileTypes: true });
  if (entries.length === 0) return done(`${at.relative || '.'} is empty.`);
  const lines = await Promise.all(
    entries
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map(async (entry) => {
        const path = at.relative ? `${at.relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) return `${path}/`;
        if (!entry.isFile()) return `${path} (${entry.isSymbolicLink() ? 'link' : 'other'})`;
        const size = await stat(join(at.absolute, entry.name)).then(
          (info) => info.size,
          () => null
        );
        return `${path}${size !== null ? ` (${bytes(size)})` : ''}`;
      })
  );
  return done(lines.join('\n'));
}

/**
 * Every file of the project, relative to its root. In a git repository
 * git says which (tracked, and untracked but not ignored), so .gitignore
 * is honoured exactly as the project means it; elsewhere the tree is
 * walked, leaving out .git and node_modules.
 */
export async function projectFiles(root: string, signal?: AbortSignal): Promise<string[]> {
  const listed = await runProcess(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, timeoutMs: 30_000, ...(signal ? { signal } : {}) }
  );
  if (listed.exitCode === 0) return listed.stdout.split('\0').filter(Boolean).sort();
  const found: string[] = [];
  const walk = async (dir: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) await walk(join(dir, entry.name), path);
      } else if (entry.isFile()) {
        found.push(path);
      }
    }
  };
  await walk(root, '');
  return found.sort();
}

/** A glob with no slash matches a name at any depth, as ripgrep's -g does. */
function matches(path: string, glob: string): boolean {
  const native = path.split('/').join(sep);
  return matchesGlob(native, glob) || (!glob.includes('/') && matchesGlob(native, `**/${glob}`));
}

export async function find(root: string, input: Input, signal?: AbortSignal): Promise<ToolAnswer> {
  const glob = str(input.glob);
  const max = Math.min(num(input.max) ?? FIND_MAX_RESULTS, FIND_MAX_RESULTS);
  const files = await projectFiles(root, signal);
  const matched = glob ? files.filter((path) => matches(path, glob)) : files;
  if (matched.length === 0) return done('No files match.');
  return done(
    matched.slice(0, max).join('\n') +
      (matched.length > max ? '\n\n(more matched — narrow the glob)' : '')
  );
}

function searchPattern(input: Input): RegExp | string {
  const pattern = str(input.pattern);
  const source =
    input.fixedStrings === true ? pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : pattern;
  try {
    return new RegExp(source, input.caseInsensitive === true ? 'i' : '');
  } catch (error) {
    return `That pattern is not a regular expression this machine can run: ${messageOf(error)}`;
  }
}

/** ripgrep, when the machine has it: its syntax is the one the tool promises. */
async function ripgrep(
  root: string,
  input: Input,
  under: string,
  signal?: AbortSignal
): Promise<string[] | null> {
  const args = ['--line-number', '--no-heading', '--color', 'never', '--max-columns', '400'];
  if (input.caseInsensitive === true) args.push('-i');
  if (input.fixedStrings === true) args.push('-F');
  if (str(input.glob)) args.push('-g', str(input.glob));
  args.push('-e', str(input.pattern), '--', under || '.');
  const ran = await runProcess('rg', args, {
    cwd: root,
    timeoutMs: 60_000,
    ...(signal ? { signal } : {}),
  });
  // 1 is "no matches"; anything else (not installed, a bad pattern) falls to the built-in search.
  if (ran.exitCode !== 0 && ran.exitCode !== 1) return null;
  return ran.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => line.replace(/^\.\//, '').replace(/^([^:]+):(\d+):/, '$1:$2: '));
}

async function builtInSearch(
  root: string,
  input: Input,
  under: string,
  limit: number,
  signal?: AbortSignal
): Promise<string[] | string> {
  const pattern = searchPattern(input);
  if (typeof pattern === 'string') return pattern;
  const glob = str(input.glob);
  const files = (await projectFiles(root, signal)).filter(
    (path) =>
      (!under || path === under || path.startsWith(`${under}/`)) && (!glob || matches(path, glob))
  );
  const found: string[] = [];
  for (const path of files) {
    if (found.length > limit || signal?.aborted) break;
    const absolute = join(root, path);
    const info = await stat(absolute).catch(() => null);
    if (!info || info.size > GREP_FILE_MAX_BYTES) continue;
    const text = await readFile(absolute, 'utf8').catch(() => null);
    if (text === null || text.includes('\0')) continue;
    text.split('\n').forEach((line, index) => {
      if (pattern.test(line)) found.push(`${path}:${index + 1}: ${line.slice(0, 400)}`);
    });
  }
  return found;
}

export async function grep(root: string, input: Input, signal?: AbortSignal): Promise<ToolAnswer> {
  if (!str(input.pattern)) return failed('A search needs a pattern.');
  const at = resolveInside(root, str(input.path));
  if (!at.ok) return failed(at.message);
  const max = Math.min(num(input.max) ?? GREP_MAX_MATCHES, GREP_MAX_MATCHES);
  const found =
    (await ripgrep(root, input, at.relative, signal)) ??
    (await builtInSearch(root, input, at.relative, max, signal));
  if (typeof found === 'string') return failed(found);
  if (found.length === 0) return done('No matches.');
  return done(
    found.slice(0, max).join('\n') +
      (found.length > max ? '\n\n(more matched — narrow the pattern, path or glob)' : '')
  );
}

/** A file's lines, each behind its number: the form an edit is aimed from. */
export function numberedLines(text: string, startLine: number): string {
  const lines = text.split('\n');
  const width = String(startLine + lines.length).length;
  return lines
    .map((line, index) => `${String(startLine + index).padStart(width, ' ')}\t${line}`)
    .join('\n');
}

export async function read(root: string, input: Input): Promise<ToolAnswer> {
  const at = resolveInside(root, str(input.path));
  if (!at.ok) return failed(at.message);
  const buffer = await readFile(at.absolute);
  if (buffer.subarray(0, 8_000).includes(0)) {
    return failed(
      `${at.relative} is a binary file (${bytes(buffer.length)}); it is not read as text.`
    );
  }
  const lines = buffer.toString('utf8').split('\n');
  const startLine = Math.max(1, num(input.startLine) ?? 1);
  if (startLine > lines.length) {
    return failed(`${at.relative} has ${lines.length} lines; there is no line ${startLine}.`);
  }
  const maxLines = num(input.maxLines) ?? lines.length;
  const maxChars = Math.min(num(input.maxChars) ?? READ_DEFAULT_CHARS, READ_MAX_CHARS);
  const numbered = numberedLines(
    lines.slice(startLine - 1, startLine - 1 + maxLines).join('\n'),
    startLine
  );
  const cut = numbered.length > maxChars;
  const body = cut ? numbered.slice(0, maxChars) : numbered;
  const shownEnd = startLine + body.split('\n').length - 1;
  return done(
    `${at.relative} — lines ${startLine}-${shownEnd} of ${lines.length} (${bytes(buffer.length)})` +
      (cut ? ` — cut at ${maxChars} characters; continue with startLine ${shownEnd}` : '') +
      `\n${body}`
  );
}

export async function write(root: string, input: Input): Promise<ToolAnswer> {
  const at = resolveInside(root, str(input.path), { write: true });
  if (!at.ok) return failed(at.message);
  const content = str(input.content);
  if (content.length > WRITE_MAX_CHARS) return failed(`At most ${WRITE_MAX_CHARS} characters.`);
  const existed = await stat(at.absolute).then(
    (info) => (info.isDirectory() ? 'dir' : 'file'),
    () => null
  );
  if (existed === 'dir') return failed(`${at.relative} is a directory.`);
  await mkdir(dirname(at.absolute), { recursive: true });
  await writeFile(at.absolute, content, 'utf8');
  return done(
    `${existed ? 'Replaced' : 'Created'} ${at.relative} (${bytes(Buffer.byteLength(content))}).`
  );
}

export async function edit(root: string, input: Input): Promise<ToolAnswer> {
  const at = resolveInside(root, str(input.path), { write: true });
  if (!at.ok) return failed(at.message);
  const oldText = str(input.oldText);
  const newText = str(input.newText);
  if (!oldText) return failed('oldText is empty.');
  const text = await readFile(at.absolute, 'utf8');
  const occurrences = text.split(oldText).length - 1;
  if (occurrences === 0) {
    return failed(
      `oldText does not occur in ${at.relative}. Whitespace and indentation must match exactly; read the file again.`
    );
  }
  if (occurrences > 1 && input.replaceAll !== true) {
    return failed(
      `oldText occurs ${occurrences} times in ${at.relative}. Include more surrounding lines to make it unique, or pass replaceAll.`
    );
  }
  await writeFile(
    at.absolute,
    input.replaceAll === true
      ? text.split(oldText).join(newText)
      : text.replace(oldText, () => newText),
    'utf8'
  );
  return done(`Edited ${at.relative} (${occurrences} replacement${occurrences === 1 ? '' : 's'}).`);
}

export async function remove(root: string, input: Input): Promise<ToolAnswer> {
  const at = resolveInside(root, str(input.path), { write: true });
  if (!at.ok) return failed(at.message);
  if (!(await stat(at.absolute).catch(() => null))) return failed(`${at.relative} does not exist.`);
  await rm(at.absolute, { recursive: true });
  return done(`Deleted ${at.relative}.`);
}

export async function move(root: string, input: Input): Promise<ToolAnswer> {
  const from = resolveInside(root, str(input.from), { write: true });
  if (!from.ok) return failed(from.message);
  const to = resolveInside(root, str(input.to), { write: true });
  if (!to.ok) return failed(to.message);
  if (!(await stat(from.absolute).catch(() => null)))
    return failed(`${from.relative} does not exist.`);
  if (await stat(to.absolute).catch(() => null)) return failed(`${to.relative} already exists.`);
  await mkdir(dirname(to.absolute), { recursive: true });
  await rename(from.absolute, to.absolute);
  return done(`Moved ${from.relative} to ${to.relative}.`);
}
