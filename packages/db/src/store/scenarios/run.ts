/**
 * The scenarios' runner: each scenario (domains/<name>/scenarios.ts) on a
 * database of its own, copied from the migrated template and emptied of
 * the rows the migrations seed, its fixture seeded parents first, its answer normalized and held to a Jest snapshot
 * written from Postgres. A changed snapshot is a changed answer: read the
 * diff before `jest -u`. A scenario whose answer moves with the clock
 * (`relativeToNow`) is run twice instead, the two answers required equal.
 *
 * The scenarios are split over the test files beside this one by domain
 * key (GROUPS), so Jest runs them in parallel; coverage.test.ts checks
 * that every scenario falls in exactly one group.
 */

import type { Scenario } from '../domain';
import { SCENARIOS } from '../domains/scenarios';
import type { DataStore } from '../types';
import { createTestDatabase } from '../../testing';

/** An answer made comparable: Dates, bytes and Maps as plain data, undefined fields marked. */
export function normalize(value: unknown): unknown {
  if (value === undefined) return { $undefined: true };
  if (value === null || typeof value !== 'object') {
    return typeof value === 'bigint' ? { $bigint: value.toString() } : value;
  }
  if (value instanceof Date)
    return { $date: Number.isNaN(value.getTime()) ? 'invalid' : value.toISOString() };
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return { $bytes: Buffer.from(value).toString('base64') };
  }
  if (value instanceof Map) {
    return {
      $map: [...value.entries()]
        .map(([k, v]) => [normalize(k), normalize(v)])
        .sort((a, b) => JSON.stringify(a[0]).localeCompare(JSON.stringify(b[0]))),
    };
  }
  if (value instanceof Set) {
    return {
      $set: [...value]
        .map(normalize)
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    };
  }
  if (Array.isArray(value)) return value.map(normalize);
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (field !== undefined) out[key] = normalize(field);
  }
  return out;
}

/** What a scenario produced: its normalized answer, or the fact (and SQLSTATE) of its failure. */
export type Outcome =
  { ok: true; value: unknown } | { ok: false; code: string | null; message: string };

export async function outcomeOf(run: () => Promise<unknown>): Promise<Outcome> {
  try {
    return { ok: true, value: normalize(await run()) };
  } catch (error) {
    const code =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string'
        ? error.code
        : null;
    return { ok: false, code, message: error instanceof Error ? error.message : String(error) };
  }
}

/** The scenario on a fresh database of its own, dropped afterwards. */
export async function runScenario(scenario: Scenario<DataStore>): Promise<Outcome> {
  const database = await createTestDatabase({ register: false });
  try {
    // From empty tables, as the scenarios are written: the rows the
    // migrations seed (default settings, built-in CI blocks) go first.
    await database.empty();
    // Fixture values are as the store reads them back: a JSON column's string is a JSON string.
    if (scenario.fixture) await database.seed(scenario.fixture, { json: 'values' });
    return await outcomeOf(() => scenario.run(database.store));
  } finally {
    await database.dispose();
  }
}

/** The domain key a scenario's method belongs to: `agentRuns` of `agentRuns.claim`. */
export function domainOf(scenario: Pick<Scenario, 'method'>): string {
  return scenario.method.split('.')[0] ?? '';
}

/**
 * Which test file runs a domain's scenarios: a few hundred scenarios
 * each, by the domain key's leading letters, so a new domain finds its
 * file without being listed.
 */
export const GROUPS = {
  agents: (domain: string) => domain.startsWith('agent'),
  'a-b': (domain: string) => /^[ab]/.test(domain) && !domain.startsWith('agent'),
  chats: (domain: string) => domain.startsWith('chat'),
  'c-other': (domain: string) => domain.startsWith('c') && !domain.startsWith('chat'),
  'd-l': (domain: string) => /^[d-l]/.test(domain),
  'm-r': (domain: string) => /^[m-r]/.test(domain),
  s: (domain: string) => domain.startsWith('s'),
  't-z': (domain: string) => /^[t-z]/.test(domain),
} satisfies Record<string, (domain: string) => boolean>;

export type GroupName = keyof typeof GROUPS;

/**
 * Creating, seeding and dropping a database is quick on the test server,
 * but a busy CI disk can stall it; a test that times out is not stopped,
 * so a scenario gets a generous ceiling rather than Jest's 5 s.
 */
const SCENARIO_TIMEOUT_MS = 60_000;

/** One test per scenario of the group's domains, each answer held to the file's snapshot. */
export function describeScenarios(group: GroupName): void {
  const inGroup = GROUPS[group];
  const scenarios = SCENARIOS.filter((scenario) => inGroup(domainOf(scenario)));

  describe(`scenarios: ${group}`, () => {
    it.each(
      scenarios.map((scenario) => [`${scenario.method}: ${scenario.name}`, scenario] as const)
    )(
      '%s',
      async (_label, scenario) => {
        const outcome = await runScenario(scenario);
        // A scenario that wants a refusal catches it inside `run`; one that
        // throws out of it is broken (a fixture that does not load, a typo).
        expect(outcome).toMatchObject({ ok: true });
        if (scenario.relativeToNow) expect(await runScenario(scenario)).toEqual(outcome);
        else if (outcome.ok) expect(outcome.value).toMatchSnapshot();
      },
      SCENARIO_TIMEOUT_MS
    );
  });
}
