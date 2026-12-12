import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentVersion, nextVersion } from './release-version.mjs';

test('the first release is 0.2.0', () => {
  assert.equal(nextVersion([]), '0.2.0');
});

test('each merge raises the minor', () => {
  assert.equal(nextVersion(['v0.2.0']), '0.3.0');
  assert.equal(nextVersion(['v0.2.0', 'v0.10.0', 'v0.9.0']), '0.11.0');
});

test('a hand-pushed major goes on from itself', () => {
  assert.equal(nextVersion(['v0.14.0', 'v1.0.0']), '1.1.0');
});

test('a patch tag counts, other tags do not', () => {
  assert.equal(nextVersion(['v0.4.0', 'v0.4.2']), '0.5.0');
  assert.equal(nextVersion(['nightly', 'v0.4', 'v0.4.0-rc1', 'release-1']), '0.2.0');
});

test('an older line tagged by hand still starts at 0.2.0', () => {
  assert.equal(nextVersion(['v0.0.3']), '0.2.0');
});

test('a re-run of a released commit keeps its version', () => {
  assert.equal(currentVersion(['v0.5.0']), '0.5.0');
  assert.equal(currentVersion(['nightly']), null);
});
