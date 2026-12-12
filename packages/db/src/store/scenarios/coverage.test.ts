/**
 * What holds without a database: every method of every repository has at
 * least one scenario, every scenario names a method that exists, and every
 * scenario runs in exactly one of the test files beside this one.
 */

import { SCENARIOS } from '../domains/scenarios';
import { createPostgresDataStore } from '../postgres';
import type { DataStore } from '../types';
import { domainOf, GROUPS } from './run';

/** `domain.method` for every method of every repository the store has. */
function storeMethods(store: DataStore): string[] {
  const methods: string[] = [];
  for (const [key, repository] of Object.entries(store)) {
    if (typeof repository !== 'object' || repository === null) continue;
    for (const [name, member] of Object.entries(repository)) {
      if (typeof member === 'function') methods.push(`${key}.${name}`);
    }
  }
  return methods.sort();
}

describe('scenario coverage', () => {
  // Never called: only which methods each repository has is read.
  const methods = storeMethods(
    createPostgresDataStore(() => {
      throw new Error('the coverage test reads no rows');
    })
  );
  const covered = new Set(SCENARIOS.map((scenario) => scenario.method));

  it('has a scenario for every repository method', () => {
    expect(methods.filter((method) => !covered.has(method))).toEqual([]);
  });

  it('names only methods that exist', () => {
    expect([...covered].filter((method) => !methods.includes(method))).toEqual([]);
  });

  it('runs every scenario in exactly one file', () => {
    const misplaced = SCENARIOS.filter(
      (scenario) =>
        Object.values(GROUPS).filter((inGroup) => inGroup(domainOf(scenario))).length !== 1
    ).map((scenario) => scenario.method);
    expect(misplaced).toEqual([]);
  });
});
