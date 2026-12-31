/* eslint-disable @typescript-eslint/consistent-type-assertions -- a fake model */
/**
 * The hourly team summaries, against a real database: people whose teams
 * changed before the hour get one rewrite each, however many of their
 * teams changed; a change inside the hour waits for the next; and the
 * model's tokens are the organization's.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { ok } from '@campfhir/safe-functions/helpers';
import type { ResolvedLlm } from '@renkei/agent-llm';
import {
  DEFAULT_TEAM_SUMMARY_PROMPT,
  teamsForPrompt,
  writeTeamContext,
} from '@renkei/agents/team-context';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { createTeamSummarySweep, summarizeTeams } from './team-summary-sweep';

useTestDataStore();

const HOUR = Date.parse('2026-12-01T10:00:00.000Z');
const LONG = `We close the books. ${'Numbers first. '.repeat(120)}`;

describe('the hourly team summaries', () => {
  let previousKey: string | undefined;
  beforeAll(() => {
    previousKey = process.env.CONTENT_ENCRYPTION_KEY;
    process.env.CONTENT_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  });
  afterAll(() => {
    if (previousKey === undefined) delete process.env.CONTENT_ENCRYPTION_KEY;
    else process.env.CONTENT_ENCRYPTION_KEY = previousKey;
  });

  /** A team led by ann with bob in, its context written and marked at `at`. */
  const team = async (name: string, at: number) => {
    const store = getDataStore().teams;
    const id = randomUUID();
    await store.create({ id, name, createdBy: 'ann' });
    await store.invite(id, 'bob', 'ann');
    await store.respond(id, 'bob', true);
    await writeTeamContext(id, LONG, 'ann');
    await store.summariesStaleForTeam(id, new Date(at));
    return id;
  };

  it('one rewrite per person for all the teams that changed, and only what was due before the hour', async () => {
    await team('Finance', HOUR - 40 * 60_000);
    await team('Payroll', HOUR - 5 * 60_000);
    const summarize = jest.fn(async (contexts: string) => `About ${contexts.length} characters.`);

    await createTeamSummarySweep(() => HOUR + 60_000, summarize)();
    // Ann and bob, once each, with both teams in the one call.
    expect(summarize).toHaveBeenCalledTimes(2);
    expect(summarize.mock.calls[0]?.[0]).toContain('Team “Finance”');
    expect(summarize.mock.calls[0]?.[0]).toContain('Team “Payroll”');
    expect(await teamsForPrompt('bob')).toMatch(/^About \d+ characters\.$/);

    // Nothing is due any more.
    await createTeamSummarySweep(() => HOUR + 6 * 60_000, summarize)();
    expect(summarize).toHaveBeenCalledTimes(2);

    // A change inside the hour waits for the next one.
    await getDataStore().teams.summaryStaleFor('bob', new Date(HOUR + 10 * 60_000));
    await createTeamSummarySweep(() => HOUR + 50 * 60_000, summarize)();
    expect(summarize).toHaveBeenCalledTimes(2);
    await createTeamSummarySweep(() => HOUR + 61 * 60_000, summarize)();
    expect(summarize).toHaveBeenCalledTimes(3);
  });

  it('a person whose rewrite fails stays due, and the others are still written', async () => {
    await team('Finance', HOUR - 40 * 60_000);
    let calls = 0;
    const summarize = async () => {
      calls += 1;
      if (calls === 1) throw new Error('the model failed');
      return 'Closes the books.';
    };
    await createTeamSummarySweep(() => HOUR + 60_000, summarize)();
    const due = await getDataStore().teams.staleSummaries(new Date(HOUR + 60_000), 10);
    expect(due.map((row) => row.subject)).toEqual(['ann']);
    expect(await teamsForPrompt('bob')).toBe('Closes the books.');
  });

  it('asks under the built-in wording, on the organization’s ledger', async () => {
    const complete = jest.fn(async () =>
      ok({
        usage: { inputTokens: 700, outputTokens: 40 },
        content: [{ type: 'text' as const, text: 'Closes the books.' }],
      })
    );
    const llm = {
      provider: { complete },
      providerName: 'stub',
      model: 'stub-1',
    } as unknown as ResolvedLlm;
    const ledger = jest.spyOn(getDataStore().usage, 'recordLlmCall');
    expect(await summarizeTeams(LONG, { llm, prompt: DEFAULT_TEAM_SUMMARY_PROMPT })).toBe(
      'Closes the books.'
    );
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({ system: DEFAULT_TEAM_SUMMARY_PROMPT })
    );
    expect(ledger).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'team_context', agentId: null })
    );
    ledger.mockRestore();
  });
});
