#!/usr/bin/env node
/**
 * The version a merge to main releases, from the repository's tags.
 *
 * Every merge to main is a minor release: the highest `vMAJOR.MINOR.PATCH`
 * tag, its minor raised by one (v0.2.0, v0.3.0, …). With no tag yet the
 * first is v0.2.0. A major release (v1.0.0) is a tag someone pushes by
 * hand; the merges after it go on from there (v1.1.0, …).
 *
 * The tag is the version: the images are stamped with it (APP_VERSION) and
 * tagged with it, and package.json's version is not read.
 *
 *   node scripts/release-version.mjs   prints the version for HEAD
 *
 * A commit that already carries a release tag (a re-run of the same
 * merge) gets that version again rather than a new one.
 */

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const FIRST = '0.2.0';
const SEMVER = /^v(\d+)\.(\d+)\.(\d+)$/;

/** The parts of a release tag, or null for any other tag. */
export function parse(tag) {
  const match = SEMVER.exec(tag.trim());
  return match ? match.slice(1, 4).map(Number) : null;
}

function compare(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** The version after the highest release tag among `tags`. */
export function nextVersion(tags) {
  const versions = tags.map(parse).filter(Boolean).sort(compare);
  const highest = versions.at(-1);
  if (!highest) return FIRST;
  const [major, minor] = highest;
  const next = `${major}.${minor + 1}.0`;
  // Below the first release only if someone tagged an older line by hand.
  return compare(parse(`v${next}`), parse(`v${FIRST}`)) < 0 ? FIRST : next;
}

/** HEAD's own release tag (highest, if several), or null. */
export function currentVersion(tagsAtHead) {
  const versions = tagsAtHead.map(parse).filter(Boolean).sort(compare);
  const highest = versions.at(-1);
  return highest ? highest.join('.') : null;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const atHead = currentVersion(git('tag', '--points-at', 'HEAD', '--list', 'v*'));
  console.log(atHead ?? nextVersion(git('tag', '--list', 'v*')));
}
