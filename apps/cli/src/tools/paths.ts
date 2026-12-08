/**
 * Keeping a tool's path inside the project folder.
 *
 * The file tools take paths relative to the folder the CLI was started
 * in, and none may leave it: not by `..`, not by an absolute path, not
 * through a link that points outside. This is a fence for the file tools
 * only. A command (run.ts) is the person's own shell and goes where it is
 * told; nothing here confines it.
 */

import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

export type Resolved =
  { ok: true; absolute: string; relative: string } | { ok: false; message: string };

function within(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** The nearest ancestor that exists, with links followed. */
function realAncestor(path: string): string {
  let current = path;
  for (;;) {
    try {
      return realpathSync(current);
    } catch {
      const parent = dirname(current);
      if (parent === current) return current;
      current = parent;
    }
  }
}

export function resolveInside(
  root: string,
  path: string,
  options: { write?: boolean } = {}
): Resolved {
  const absolute = resolve(root, path || '.');
  if (!within(root, absolute)) {
    return { ok: false, message: `${path} is outside the project folder.` };
  }
  if (!within(realAncestor(root), realAncestor(absolute))) {
    return { ok: false, message: `${path} leads outside the project folder through a link.` };
  }
  const rel = relative(root, absolute).split(sep).join('/');
  if (options.write && (rel === '.git' || rel.startsWith('.git/'))) {
    return { ok: false, message: 'Nothing under .git is written by hand.' };
  }
  if (options.write && rel === '') {
    return { ok: false, message: 'That is the project folder itself.' };
  }
  return { ok: true, absolute, relative: rel };
}
