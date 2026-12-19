/**
 * The counts behind which tools a chat declares (tool-offer.ts), on a
 * test database: a chat's own tool call is written to the ledger as the
 * person's, and the offer is read from people's calls up to yesterday.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { createLocalToolSet, textResult, type LocalToolContext } from './local-tools';
import { resourceCipher } from './content-crypto';
import { BUILT_IN_CALLS_NEEDED } from './tool-offer';
import { currentToolOffer, forgetToolOffer, recordBuiltInCall } from './tool-popularity';

useTestDataStore();

const NOW = new Date('2026-09-04T10:00:00Z');
const YESTERDAY = new Date('2026-09-03T10:00:00Z');

async function called(tool: string, connector: string, times: number, at = YESTERDAY) {
  for (let index = 0; index < times; index += 1) {
    await getDataStore().toolUsage.recordCall({
      id: randomUUID(),
      subject: 'ada',
      agentId: null,
      tool,
      connector,
      status: 'ok',
      startedAt: at,
      endedAt: at,
      durationMs: 0,
      errorSummary: null,
    });
  }
}

beforeEach(() => {
  forgetToolOffer();
  delete process.env.RENKEI_TOOL_DEFERRAL;
});

describe('the offer read from the ledger', () => {
  it('knows nothing in an organization with no calls on record', async () => {
    const offer = await currentToolOffer(NOW);
    expect(offer.defersBuiltIns).toBe(false);
    expect(offer.popularConnectorTools).toEqual([]);
  });

  it('counts people’s calls up to yesterday, and not today’s', async () => {
    await called('chat_write_file', 'renkei', BUILT_IN_CALLS_NEEDED);
    await called('jira_search_issues', 'jira', 25);
    await called('jira_get_issue', 'jira', 40, NOW);
    const offer = await currentToolOffer(NOW);
    expect(offer.defersBuiltIns).toBe(true);
    expect([...offer.popularBuiltIns]).toEqual(['chat_write_file']);
    expect(offer.popularConnectorTools).toEqual(['jira_search_issues']);
  });

  it('is switched off by RENKEI_TOOL_DEFERRAL=off', async () => {
    await called('chat_write_file', 'renkei', BUILT_IN_CALLS_NEEDED);
    process.env.RENKEI_TOOL_DEFERRAL = 'off';
    expect((await currentToolOffer(NOW)).defersBuiltIns).toBe(false);
  });
});

describe('a call of one of the chat’s own tools', () => {
  const context: LocalToolContext = {
    subject: 'ada',
    roles: [],
    chatId: '00000000-0000-4000-8000-000000000001',
    cipher: resourceCipher({
      id: '00000000-0000-4000-8000-00000000c1fe',
      key: Buffer.alloc(32, 7),
    }),
    spaceId: null,
    readOnly: false,
  };

  it('is counted as the person’s, under Renkei’s own name, failed or not', async () => {
    const tools = createLocalToolSet(
      [
        {
          def: { name: 'chat_note', description: 'n', inputSchema: { type: 'object' } },
          execute: async () => textResult('noted'),
        },
        {
          def: { name: 'chat_break', description: 'b', inputSchema: { type: 'object' } },
          execute: async () => {
            throw new Error('no');
          },
        },
      ],
      recordBuiltInCall
    );
    await tools.run('chat_note', {}, context);
    await tools.run('chat_break', {}, context);
    const window = { span: { days: 1, endOffsetDays: 0 }, timeZone: 'UTC', now: new Date() };
    // The rows are written beside the call, not before it answers.
    const people = () => getDataStore().usage.toolsByCaller(window, 'ada', 10, 'people');
    for (let tries = 0; tries < 50 && (await people()).length < 2; tries += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(await people()).toEqual([
      { tool: 'chat_break', connector: 'renkei', calls: 1, errors: 1, botCalls: 0, botErrors: 0 },
      { tool: 'chat_note', connector: 'renkei', calls: 1, errors: 0, botCalls: 0, botErrors: 0 },
    ]);
  });
});
