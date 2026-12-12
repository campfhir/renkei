import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GROUPS, groupOf, missingDirs, packagesOf } from './test-groups.mjs';

test('every folder a group names holds a package', () => {
  assert.deepEqual(missingDirs(), []);
});

test('every package is in exactly one group, and every group has one', () => {
  const all = GROUPS.flatMap((group) => packagesOf(group).map((pkg) => pkg.dir));
  assert.equal(new Set(all).size, all.length);
  for (const group of GROUPS) assert.ok(packagesOf(group).length > 0, group);
});

test('a package no group names is the platform’s', () => {
  assert.equal(groupOf('packages/a-new-one'), 'platform');
  assert.equal(groupOf('packages/connector-microsoft'), 'vendors');
});
