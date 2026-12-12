/**
 * Resolves once a file exists. A test whose real process marks a point in
 * its run (the command has started, the cell is running) waits on this to
 * act at that point, rather than after a guess at how long getting there
 * takes. The directory is watched before the file is looked for, so a file
 * made in between is not missed.
 *
 * Given the run itself as `orEnd`, it also resolves when the run ends
 * without making the file (a command that could not start), so the test
 * goes on to its assertions and fails on what the run answered instead of
 * hanging until its timeout.
 */

import { existsSync, watch } from 'node:fs';
import { dirname } from 'node:path';

export function appears(path: string, orEnd?: Promise<unknown>): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      watcher.close();
      resolve();
    };
    const check = (): void => {
      if (existsSync(path)) finish();
    };
    const watcher = watch(dirname(path), check);
    void orEnd?.then(finish, finish);
    check();
  });
}
