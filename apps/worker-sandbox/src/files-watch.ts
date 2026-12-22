/**
 * What changed in a checkout, said as it happens: the code pane's tree
 * and editor follow the disk through this (`workspaces/watch`), whoever
 * wrote to it — a chat's command, a test run, a branch switch, a save.
 *
 * Each folder of the checkout has an inotify watch (`fs.watch`), except
 * `.git` and whatever is gitignored: a node_modules would spend the
 * machine's watches on files nobody follows. An event says only that a
 * folder moved; what moved in it is read off the disk once the folder has
 * been quiet for a moment (or has been busy for a second), by comparing
 * the files git would show with how they last were. So a burst — a
 * checkout of another branch, a formatter over a hundred files — is one
 * batch, and a file written and taken away again inside it is none.
 *
 * The repository's own directory is watched for the one thing a file's
 * bytes do not show: HEAD moving (a commit, a switch), which changes
 * what counts as changed.
 *
 * One checkout is watched once however many people look at it: the
 * watches start with the first listener and go with the last. A checkout
 * too large to watch, or a machine out of watches, is said to the
 * listener as `unwatched`; the pane then reads again when a turn ends.
 */

import { watch, type FSWatcher } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { logger } from './logger';
import type { RunResult } from './workspaces';

const COMPONENT = 'worker-sandbox/files-watch';

/** How long the disk is left to settle before it is read. */
const QUIET_MS = 300;
/** The longest a disk that never settles goes unread. */
const BUSY_MS = 1_000;
/** Past these a checkout is not watched. */
const MAX_FILES = 50_000;
const MAX_FOLDERS = 8_000;
/** Paths of one kind a batch names; past it, `more` says to read everything again. */
export const BATCH_MAX_PATHS = 500;
const STAT_AT_ONCE = 100;

export interface FilesChanged {
  type: 'changed';
  added: string[];
  changed: string[];
  deleted: string[];
  /** Folders where something git does not list came or went: an empty folder, an ignored file. */
  folders: string[];
  /** HEAD moved: another commit, or another branch. */
  head: boolean;
  /** Not every path is named. */
  more: boolean;
}

export type FilesWatchEvent =
  { type: 'ready' } | FilesChanged | { type: 'unwatched'; reason: 'too-large' | 'failed' };

type Listener = (event: FilesWatchEvent) => void;

/** Runs git in the checkout, as the checkout's owner. */
export type GitRunner = (args: string[]) => Promise<RunResult>;

/** The checkout cannot be watched, and why. */
class Unwatchable extends Error {
  constructor(
    readonly reason: 'too-large' | 'failed',
    message: string
  ) {
    super(message);
  }
}

function folderOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

function under(folder: string, name: string): string {
  return folder ? `${folder}/${name}` : name;
}

class CheckoutWatch {
  readonly listeners = new Set<Listener>();
  private readonly folders = new Map<string, FSWatcher>();
  private gitWatcher: FSWatcher | null = null;
  /** Each file git shows, with what tells one version of it from the next. */
  private files = new Map<string, string>();
  private head = '';
  /** Folders with an event since the last look, and whether a name came or went there. */
  private dirty = new Map<string, boolean>();
  private headDirty = false;
  private dirtySince: number | null = null;
  private timer: NodeJS.Timeout | null = null;
  private looking = false;
  private ready = false;
  private closed = false;

  constructor(
    private readonly dir: string,
    private readonly git: GitRunner,
    private readonly onEnd: () => void
  ) {}

  async start(): Promise<void> {
    try {
      const gitDir = (await this.ask(['rev-parse', '--absolute-git-dir'])).trim();
      if (this.closed) return;
      this.gitWatcher = watch(gitDir, { persistent: false }, (_event, name) => {
        // Other names come and go with every git command; these move with HEAD.
        if (name === 'HEAD' || name === 'index' || name === 'COMMIT_EDITMSG') {
          this.headDirty = true;
          this.schedule();
        }
      });
      this.gitWatcher.on('error', () => undefined);
      this.dirty.set('', true);
      await this.look();
      if (this.closed) return;
      this.ready = true;
      this.tell({ type: 'ready' });
      if (this.dirty.size > 0 || this.headDirty) this.schedule();
    } catch (error) {
      this.fail(error);
    }
  }

  add(listener: Listener): void {
    this.listeners.add(listener);
    if (this.ready) listener({ type: 'ready' });
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.gitWatcher?.close();
    for (const watcher of this.folders.values()) watcher.close();
    this.folders.clear();
  }

  private tell(event: FilesWatchEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private fail(error: unknown): void {
    if (this.closed) return;
    const reason = error instanceof Unwatchable ? error.reason : 'failed';
    logger.warn(
      'a checkout is no longer watched for changes ({reason}: {error}); its code pane reads again when a turn ends',
      {
        component: COMPONENT,
        reason,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    this.close();
    this.tell({ type: 'unwatched', reason });
    this.onEnd();
  }

  private async ask(args: string[]): Promise<string> {
    const result = await this.git(args);
    if (result.truncated) throw new Unwatchable('too-large', `git ${args[0]} listed too much`);
    if (result.exitCode !== 0) {
      throw new Unwatchable('failed', result.stderr.trim() || `git ${args[0]} failed`);
    }
    return result.stdout;
  }

  /** Look once the disk has been quiet for a moment, or busy for long enough. */
  private schedule(): void {
    if (this.closed || this.looking || !this.ready) return;
    const now = Date.now();
    this.dirtySince ??= now;
    if (this.timer) clearTimeout(this.timer);
    const wait = Math.max(0, Math.min(QUIET_MS, this.dirtySince + BUSY_MS - now));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.look().then(
        () => {
          if (this.dirty.size > 0 || this.headDirty) this.schedule();
        },
        (error: unknown) => this.fail(error)
      );
    }, wait);
    this.timer.unref();
  }

  /**
   * Read the folders that moved, and say what is different. The watches
   * come first and the files after, so a write during the look is an
   * event for the next one, never missed between the two.
   */
  private async look(): Promise<void> {
    this.looking = true;
    try {
      const dirty = this.dirty;
      this.dirty = new Map();
      this.headDirty = false;
      this.dirtySince = null;

      if (dirty.size > 0) await this.followFolders([...dirty.keys()]);
      const files = dirty.size > 0 ? await this.readFiles(dirty) : this.files;
      const head = await this.readHead();
      if (this.closed) return;

      if (this.ready) this.report(files, head, dirty);
      this.files = files;
      this.head = head;
    } finally {
      this.looking = false;
    }
  }

  private report(files: Map<string, string>, head: string, dirty: Map<string, boolean>): void {
    const added: string[] = [];
    const changed: string[] = [];
    const deleted: string[] = [];
    for (const [path, version] of files) {
      const before = this.files.get(path);
      if (before === undefined) added.push(path);
      else if (before !== version) changed.push(path);
    }
    for (const path of this.files.keys()) if (!files.has(path)) deleted.push(path);
    const named = new Set([...added, ...deleted].map(folderOf));
    const folders = [...dirty].filter(([path, moved]) => moved && !named.has(path)).map(([p]) => p);
    const headMoved = head !== this.head;
    const lists = [added, changed, deleted, folders];
    if (!headMoved && lists.every((list) => list.length === 0)) return;
    // The files were read many at a time, in whatever order the disk answered.
    for (const list of lists) list.sort();
    this.tell({
      type: 'changed',
      added: added.slice(0, BATCH_MAX_PATHS),
      changed: changed.slice(0, BATCH_MAX_PATHS),
      deleted: deleted.slice(0, BATCH_MAX_PATHS),
      folders: folders.slice(0, BATCH_MAX_PATHS),
      head: headMoved,
      more: lists.some((list) => list.length > BATCH_MAX_PATHS),
    });
  }

  private async readHead(): Promise<string> {
    // A repository with no commit yet has no HEAD to name; that is a state like another.
    const result = await this.git(['rev-parse', 'HEAD', '--abbrev-ref', 'HEAD']);
    return result.exitCode === 0 ? result.stdout.trim() : '';
  }

  /** The files git shows, each with its version; only folders that moved are read again. */
  private async readFiles(dirty: Map<string, boolean>): Promise<Map<string, string>> {
    const listed = await this.ask([
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--deduplicate',
    ]);
    const paths = listed.split('\0').filter(Boolean);
    if (paths.length > MAX_FILES) {
      throw new Unwatchable('too-large', `${paths.length} files`);
    }
    const files = new Map<string, string>();
    const unread: string[] = [];
    for (const path of paths) {
      const known = this.files.get(path);
      if (known !== undefined && !dirty.has(folderOf(path))) files.set(path, known);
      else unread.push(path);
    }
    for (let at = 0; at < unread.length; at += STAT_AT_ONCE) {
      await Promise.all(
        unread.slice(at, at + STAT_AT_ONCE).map(async (path) => {
          try {
            const stats = await lstat(join(this.dir, path));
            files.set(path, `${stats.size}:${stats.mtimeMs}`);
          } catch {
            // Git still has it, the disk does not: deleted.
          }
        })
      );
    }
    return files;
  }

  /** Watch the folders that moved anew, and every folder now under them; drop the ones gone. */
  private async followFolders(moved: string[]): Promise<void> {
    const ignored = new Set(
      (
        await this.ask([
          'ls-files',
          '-z',
          '--others',
          '--ignored',
          '--exclude-standard',
          '--directory',
        ])
      )
        .split('\0')
        .filter((path) => path.endsWith('/'))
        .map((path) => path.slice(0, -1))
    );
    // Ignored since: a .gitignore that now names a folder we follow.
    for (const path of this.folders.keys()) if (ignored.has(path)) this.dropFolder(path);

    const queue = [...moved];
    const seen = new Set<string>();
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      if (this.closed) return;
      if (seen.has(path) || ignored.has(path)) continue;
      seen.add(path);
      // A folder removed and made again has the same name and a dead
      // watch, so one that moved is always watched afresh.
      this.folders.get(path)?.close();
      this.folders.delete(path);
      let entries;
      try {
        this.watchFolder(path);
        entries = await readdir(join(this.dir, path), { withFileTypes: true });
      } catch (error) {
        if (error instanceof Unwatchable) throw error;
        this.dropFolder(path);
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name === '.git') continue;
        const child = under(path, entry.name);
        if (!this.folders.has(child)) queue.push(child);
      }
    }
  }

  private watchFolder(path: string): void {
    if (this.folders.size >= MAX_FOLDERS) {
      throw new Unwatchable('too-large', `more than ${MAX_FOLDERS} folders`);
    }
    let watcher: FSWatcher;
    try {
      watcher = watch(join(this.dir, path), { persistent: false }, (event) => {
        this.dirty.set(path, event === 'rename' || this.dirty.get(path) === true);
        this.schedule();
      });
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : '';
      if (code === 'ENOSPC' || code === 'EMFILE') {
        throw new Unwatchable('failed', `this machine has no file watches left (${String(code)})`);
      }
      throw error;
    }
    watcher.on('error', () => this.dropFolder(path));
    this.folders.set(path, watcher);
  }

  /** Stop following a folder and everything under it. */
  private dropFolder(path: string): void {
    for (const [followed, watcher] of this.folders) {
      if (followed !== path && !followed.startsWith(`${path}/`)) continue;
      watcher.close();
      this.folders.delete(followed);
    }
  }
}

/** The checkouts being watched, each once. */
export class FilesWatches {
  private readonly watches = new Map<string, CheckoutWatch>();

  /** Hear what changes in the checkout at `dir`; answers how to stop. */
  subscribe(dir: string, git: GitRunner, listener: Listener): () => void {
    let entry = this.watches.get(dir);
    if (entry) {
      entry.add(listener);
    } else {
      const made: CheckoutWatch = new CheckoutWatch(dir, git, () => {
        if (this.watches.get(dir) === made) this.watches.delete(dir);
      });
      made.add(listener);
      this.watches.set(dir, made);
      entry = made;
      void made.start();
    }
    const joined = entry;
    return () => {
      joined.listeners.delete(listener);
      if (joined.listeners.size > 0) return;
      joined.close();
      if (this.watches.get(dir) === joined) this.watches.delete(dir);
    };
  }

  count(): number {
    return this.watches.size;
  }

  closeAll(): void {
    for (const each of this.watches.values()) each.close();
    this.watches.clear();
  }
}
