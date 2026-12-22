/**
 * The files watch on a real git checkout: what is said when files are
 * written, changed and deleted, in one batch per burst; what is never
 * said (ignored folders, git's own); and HEAD moving.
 */

import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FilesWatches, type FilesChanged, type FilesWatchEvent } from './files-watch';
import { runGit } from './workspaces';

let dir: string;
let watches: FilesWatches;
let heard: FilesWatchEvent[];

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd: dir,
    stdio: 'pipe',
  });

const run = (args: string[]) =>
  runGit({ cwd: dir, home: dir, identity: null, env: {}, timeoutMs: 15_000 }, args);

const batches = () => heard.filter((event): event is FilesChanged => event.type === 'changed');

async function until(what: () => boolean): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!what()) {
    if (Date.now() > deadline) throw new Error(`never heard; so far ${JSON.stringify(heard)}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Longer than a burst is collected for. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 900));

/** A listener on the checkout, ready to hear. */
async function listen(): Promise<() => void> {
  const stop = watches.subscribe(dir, run, (event) => heard.push(event));
  await until(() => heard.length > 0);
  expect(heard).toEqual([{ type: 'ready' }]);
  return stop;
}

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'renkei-watch-')));
  heard = [];
  watches = new FilesWatches();
  await mkdir(join(dir, 'src'));
  await writeFile(join(dir, 'README.md'), '# demo\n');
  await writeFile(join(dir, 'src', 'a.ts'), 'a\n');
  await writeFile(join(dir, 'src', 'b.ts'), 'b\n');
  await writeFile(join(dir, '.gitignore'), 'node_modules/\n');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'first');
});

afterEach(async () => {
  watches.closeAll();
  await rm(dir, { recursive: true, force: true });
});

it('a burst of writes, edits and deletes is one batch, by kind', async () => {
  await listen();
  await writeFile(join(dir, 'package.json'), '{}');
  await writeFile(join(dir, 'src', 'a.ts'), 'changed\n');
  await rm(join(dir, 'src', 'b.ts'));
  await until(() => batches().length > 0);
  await settle();
  expect(batches()).toEqual([
    {
      type: 'changed',
      added: ['package.json'],
      changed: ['src/a.ts'],
      deleted: ['src/b.ts'],
      folders: [],
      head: false,
      more: false,
    },
  ]);
});

it('files in new folders are heard, and later ones in them too', async () => {
  await listen();
  await mkdir(join(dir, 'app', 'main'), { recursive: true });
  await until(() => batches().length > 0);
  // Nothing git lists yet: the root is named, for its new empty folder.
  expect(batches()[0]).toMatchObject({ added: [], folders: [''] });
  await writeFile(join(dir, 'app', 'main', 'x.xml'), '<x/>');
  await until(() => batches().length > 1);
  expect(batches()[1]).toMatchObject({ added: ['app/main/x.xml'] });
});

it('a folder removed and made again is still followed', async () => {
  await listen();
  await rm(join(dir, 'src'), { recursive: true });
  await mkdir(join(dir, 'src'));
  await until(() => batches().length > 0);
  await settle();
  heard = [];
  await writeFile(join(dir, 'src', 'c.ts'), 'c\n');
  await until(() => batches().length > 0);
  expect(batches()[0]).toMatchObject({ added: ['src/c.ts'] });
});

it('a folder renamed is its files gone and come', async () => {
  await listen();
  await rename(join(dir, 'src'), join(dir, 'lib'));
  await until(() => batches().length > 0);
  expect(batches()[0]).toMatchObject({
    added: ['lib/a.ts', 'lib/b.ts'],
    deleted: ['src/a.ts', 'src/b.ts'],
  });
});

it('what is inside an ignored folder is never said', async () => {
  await mkdir(join(dir, 'node_modules', 'left-pad'), { recursive: true });
  await listen();
  await writeFile(join(dir, 'node_modules', 'left-pad', 'index.js'), '1');
  await writeFile(join(dir, 'node_modules', 'x.js'), '1');
  await settle();
  expect(batches()).toEqual([]);
});

it('a commit says HEAD moved, with no file; reading the status says nothing', async () => {
  await writeFile(join(dir, 'src', 'a.ts'), 'changed\n');
  await listen();
  git('status');
  await settle();
  expect(batches()).toEqual([]);
  git('commit', '-qam', 'second');
  await until(() => batches().length > 0);
  await settle();
  expect(batches()).toEqual([
    { type: 'changed', added: [], changed: [], deleted: [], folders: [], head: true, more: false },
  ]);
});

it('a branch switch says HEAD moved and what the branch has differently', async () => {
  git('switch', '-qc', 'other');
  await rm(join(dir, 'src', 'b.ts'));
  await writeFile(join(dir, 'NOTES.md'), 'n\n');
  git('add', '-A');
  git('commit', '-qm', 'other');
  git('switch', '-q', 'main');
  await listen();
  git('switch', '-q', 'other');
  await until(() => batches().length > 0);
  await settle();
  expect(batches()).toHaveLength(1);
  expect(batches()[0]).toMatchObject({ added: ['NOTES.md'], deleted: ['src/b.ts'], head: true });
});

it('two listeners share one watch, which goes with the last of them', async () => {
  const stop = await listen();
  const second: FilesWatchEvent[] = [];
  const stopSecond = watches.subscribe(dir, run, (event) => second.push(event));
  expect(second).toEqual([{ type: 'ready' }]);
  expect(watches.count()).toBe(1);
  stop();
  await writeFile(join(dir, 'README.md'), 'again\n');
  await until(() => second.length > 1);
  expect(heard).toHaveLength(1);
  stopSecond();
  expect(watches.count()).toBe(0);
});

it('a directory that is no repository is said to be unwatched', async () => {
  await rm(join(dir, '.git'), { recursive: true });
  watches.subscribe(dir, run, (event) => heard.push(event));
  await until(() => heard.length > 0);
  expect(heard).toEqual([{ type: 'unwatched', reason: 'failed' }]);
  expect(watches.count()).toBe(0);
});
