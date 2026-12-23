/**
 * The briefing job on a test database, with a scripted model and tool
 * server. What must hold:
 *
 *  - each connector is read under a token that names its read tools only;
 *  - what is stored is sealed, and the document is what Home can draw;
 *  - the spend is on the ledger as 'briefing' and off the person's limits;
 *  - without their key nothing is read; with it turned off, nothing at all;
 *  - one connector failing does not cost them the briefing.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { err, ok } from '@campfhir/safe-functions/helpers';
import type { LlmRequest, LlmResponse, ResolvedLlm } from '@renkei/agent-llm';
import { NOTHING_NEW, WRITE_BRIEFING_TOOL, parseBriefingDocument } from '@renkei/briefing';
import { invalidateSettingsCache, setOrgSettings } from '@renkei/settings';
import { patchAccountPrefs, patchBriefingPrefs, patchChatModelPrefs } from '@renkei/user-prefs';
import { createBriefingHandler, createBriefingRedraftHandler, sourcesOf } from './briefing';
import type { McpClient } from './mcp-client';

let delegated = true;
const FAKE_SEAL = 'uenc1:test:';
const fakeSeal = (value: string): string =>
  FAKE_SEAL + Buffer.from(value, 'utf8').toString('base64');
const fakeOpen = (stored: string): string | null =>
  stored.startsWith(FAKE_SEAL)
    ? Buffer.from(stored.slice(FAKE_SEAL.length), 'base64').toString('utf8')
    : null;
jest.mock('@renkei/delegate-client', () => ({
  delegateClient: () => ({
    keyStatus: async () => ({
      ok: true,
      val: {
        enrolled: true,
        sessionInstances: [],
        automationInstances: delegated ? ['instance-1'] : [],
      },
    }),
    sealForSubject: async (_subject: string, values: string[]) => ({
      ok: true,
      val: values.map(fakeSeal),
    }),
    openForSubject: async (_subject: string, stored: string[]) => ({
      ok: true,
      val: stored.map(fakeOpen),
    }),
  }),
}));

/** Everything the person's own token lists: two connectors with a summary, one without. */
const TOOLS: { name: string; kind: 'read' | 'act' }[] = [
  { name: 'jira_search_issues', kind: 'read' },
  { name: 'jira_create_issue', kind: 'act' },
  { name: 'outlook_list_messages', kind: 'read' },
  { name: 'outlook_send_mail', kind: 'act' },
  { name: 'onbase_find_documents', kind: 'read' },
];

const DOCUMENT = {
  lead: { title: 'Reply to Grace about the budget', why: 'She needs it before noon.' },
  waitingOnYou: [{ title: 'Review the release notes', detail: 'Asked yesterday' }],
  goodToKnow: ['Two work items moved to done.'],
  prompts: ['Draft my reply to Grace'],
};

type Scripted = (request: LlmRequest) => LlmResponse | 'fail';

const says = (text: string): LlmResponse => ({
  content: [{ type: 'text', text }],
  stopReason: 'end_turn',
  usage: { inputTokens: 10, outputTokens: 5 },
});
const calls = (name: string, input: Record<string, unknown> = {}): LlmResponse => ({
  content: [{ type: 'tool_use', id: `tu_${randomUUID().slice(0, 6)}`, name, input }],
  stopReason: 'tool_use',
  usage: { inputTokens: 10, outputTokens: 5 },
});
const lastWasToolResult = (request: LlmRequest): boolean =>
  request.messages.at(-1)?.content.some((block) => block.type === 'tool_result') ?? false;

/** A model that reads once per connector, reports, and writes DOCUMENT when asked to merge. */
const reads: Scripted = (request) => {
  const tools = (request.tools ?? []).map((tool) => tool.name);
  if (tools.includes(WRITE_BRIEFING_TOOL)) return calls(WRITE_BRIEFING_TOOL, DOCUMENT);
  if (lastWasToolResult(request)) return says(`Report from ${tools.join(',')}`);
  return calls(tools[0]);
};

function harness(script: Scripted) {
  const requests: LlmRequest[] = [];
  const minted: (readonly string[] | undefined)[] = [];
  const revoked: string[] = [];
  const models: (string | null)[] = [];
  const toolCalls: { token: string; name: string }[] = [];
  const llm: ResolvedLlm = {
    provider: {
      complete: async (request) => {
        requests.push(request);
        const response = script(request);
        return response === 'fail'
          ? err('invalid_request' as const, { message: 'refused' })
          : ok(response);
      },
    },
    modelConfigId: randomUUID(),
    providerName: 'anthropic',
    model: 'stub-model',
    maxOutputTokens: 512,
  };
  const client = (token: string): McpClient => {
    const named = minted[Number(token)];
    const listed = TOOLS.filter((tool) => !named || named.includes(tool.name));
    return {
      initialize: async () => undefined,
      listTools: async () =>
        listed.map((tool) => ({
          name: tool.name,
          description: `${tool.name} tool`,
          inputSchema: { type: 'object' },
          kind: tool.kind,
        })),
      callTool: async (name) => {
        if (!listed.some((tool) => tool.name === name)) throw new Error(`not named: ${name}`);
        toolCalls.push({ token, name });
        return { content: [{ type: 'text', text: `rows of ${name}` }], isError: false, meta: {} };
      },
    };
  };
  const handle = createBriefingHandler({
    webBaseUrl: 'http://web.test',
    createMcpClient: client,
    mintToken: async (input) => `${minted.push(input.tools) - 1}`,
    revokeToken: async (token) => {
      revoked.push(token);
    },
    resolveLlm: async (modelId) => {
      models.push(modelId);
      return ok(llm);
    },
  });
  const redraft = createBriefingRedraftHandler({ resolveLlm: async () => ok(llm) });
  return { handle, redraft, requests, minted, revoked, toolCalls, models };
}

async function person(): Promise<string> {
  const subject = `briefed-${randomUUID().slice(0, 8)}`;
  await getDataStore().identities.upsert({
    subject,
    email: `${subject}@example.com`,
    displayName: 'Ada Lovelace',
    idpGroups: [],
  });
  return subject;
}

async function briefingOf(subject: string) {
  const row = await getDataStore().briefings.get(subject);
  const opened = row?.content ? fakeOpen(row.content) : null;
  return { row, document: opened ? parseBriefingDocument(JSON.parse(opened)) : null };
}

describe('sourcesOf', () => {
  const listed = TOOLS.map((tool) => ({
    ...tool,
    description: '',
    inputSchema: { type: 'object' },
  }));

  it('is the connectors that offer a summary, each with its read tools only', () => {
    expect(
      sourcesOf(listed, []).map((source) => [source.connector, source.tools.map((t) => t.name)])
    ).toEqual([
      ['jira', ['jira_search_issues']],
      ['microsoft', ['outlook_list_messages']],
    ]);
  });

  it('reads meetings and shared knowledge too', () => {
    const more = ['zoom_list_recordings', 'zoom_get_transcript', 'search_knowledge'].map(
      (name) => ({ name, kind: 'read' as const, description: '', inputSchema: { type: 'object' } })
    );
    expect(
      sourcesOf(more, []).map((source) => [source.connector, source.tools.map((t) => t.name)])
    ).toEqual([
      ['knowledge', ['search_knowledge']],
      ['zoom', ['zoom_list_recordings', 'zoom_get_transcript']],
    ]);
  });

  it('leaves out a connector the organization keeps out of briefings', () => {
    const rules = { jira: { allowed: false, lookFor: null } };
    expect(sourcesOf(listed, [], rules).map((source) => source.connector)).toEqual(['microsoft']);
  });

  it('looks for what the organization wrote for a connector', () => {
    const rules = { jira: { allowed: true, lookFor: 'Only what is blocked.' } };
    const jira = sourcesOf(listed, [], rules).find((source) => source.connector === 'jira');
    expect(jira?.summary.lookFor).toBe('Only what is blocked.');
  });

  it('leaves out a connector the person left out', () => {
    expect(sourcesOf(listed, ['jira']).map((source) => source.connector)).toEqual(['microsoft']);
  });
});

const ZOOM_TOOLS = ['zoom_list_recordings', 'zoom_get_transcript'];

describe('briefing job', () => {
  beforeEach(() => {
    delegated = true;
    invalidateSettingsCache();
  });
  useTestDataStore();

  it('reads each connector with its own read tools and writes one sealed briefing', async () => {
    const subject = await person();
    const { handle, minted, revoked, toolCalls, requests } = harness(reads);
    await handle({ payload: { subject } });

    // The probe names nothing; each digest's token names one connector's read tools.
    expect(minted).toEqual([undefined, ['jira_search_issues'], ['outlook_list_messages']]);
    expect(toolCalls.map((call) => call.name).sort()).toEqual([
      'jira_search_issues',
      'outlook_list_messages',
    ]);
    expect(revoked.sort()).toEqual(['0', '1', '2']);

    const { row, document } = await briefingOf(subject);
    expect(row?.content?.startsWith(FAKE_SEAL)).toBe(true);
    expect(row?.runningSince).toBeNull();
    expect(row?.lastError).toBeNull();
    expect(document?.lead?.title).toBe('Reply to Grace about the budget');
    expect(document?.waitingOnYou).toHaveLength(1);

    const digests = await getDataStore().briefings.listDigests(subject);
    expect(digests.map((digest) => digest.connector)).toEqual(['jira', 'microsoft']);
    expect(fakeOpen(digests[0].content)).toBe('Report from jira_search_issues');

    // The merge is told what each part is about, never which product it came from.
    const merge = requests.at(-1);
    const notes = merge?.messages[0].content.flatMap((b) => (b.type === 'text' ? [b.text] : []));
    expect(notes?.join('')).toContain('<note about="work items"');
    expect(notes?.join('')).toContain('<note about="mail and calendar"');
  });

  it('tells every run the person’s own day, and keeps the zone it was written in', async () => {
    const subject = await person();
    await patchBriefingPrefs(subject, { timeZone: 'America/New_York' });
    await patchAccountPrefs(subject, { timeZone: 'Asia/Tokyo' });
    const { handle, requests } = harness(reads);
    await handle({ payload: { subject } });

    for (const request of requests) {
      expect(JSON.stringify(request.system)).toContain('their time zone is Asia/Tokyo');
    }
    expect((await briefingOf(subject)).document?.timeZone).toBe('Asia/Tokyo');
  });

  it('puts the spend on the ledger as briefing, off the person’s limits', async () => {
    const subject = await person();
    const { handle } = harness(reads);
    const before = new Date(Date.now() - 60_000);
    await handle({ payload: { subject } });

    expect(await getDataStore().tokenLimits.spentSince(subject, before)).toEqual([]);
  });

  it('skips a connector the person left out and drops what it last said', async () => {
    const subject = await person();
    const first = harness(reads);
    await first.handle({ payload: { subject } });

    await patchBriefingPrefs(subject, { excludedConnectors: ['jira'] });
    const second = harness(reads);
    await second.handle({ payload: { subject } });

    expect(second.minted).toEqual([undefined, ['outlook_list_messages']]);
    const digests = await getDataStore().briefings.listDigests(subject);
    expect(digests.map((digest) => digest.connector)).toEqual(['microsoft']);
  });

  it('reads a connector for what the person wrote', async () => {
    const subject = await person();
    await patchBriefingPrefs(subject, { lookFor: { jira: 'Only what blocks the launch.' } });
    const { handle, requests } = harness(reads);
    await handle({ payload: { subject } });
    const told = requests.filter((request) =>
      JSON.stringify(request.system).includes('Only what blocks the launch.')
    );
    expect(told.length).toBeGreaterThan(0);
    expect(JSON.stringify(told[0].tools)).toContain('jira_search_issues');
  });

  it('writes an empty briefing, without a merge, when nothing is new anywhere', async () => {
    const subject = await person();
    const { handle, requests } = harness(() => says(NOTHING_NEW));
    await handle({ payload: { subject } });

    expect(requests).toHaveLength(2);
    const { row, document } = await briefingOf(subject);
    expect(row?.generatedAt).not.toBeNull();
    expect(document?.lead).toBeNull();
    expect(document?.waitingOnYou).toEqual([]);
  });

  it('keeps what a connector last said when reading it fails this time', async () => {
    const subject = await person();
    await harness(reads).handle({ payload: { subject } });

    const { handle, requests } = harness((request) => {
      const tools = (request.tools ?? []).map((tool) => tool.name);
      if (tools.includes('jira_search_issues')) return 'fail';
      return reads(request);
    });
    await handle({ payload: { subject } });

    const merge = requests.at(-1);
    const notes = merge?.messages[0].content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('');
    expect(notes).toContain('Report from jira_search_issues');
    expect(notes).toContain('Report from outlook_list_messages');
    expect((await briefingOf(subject)).row?.lastError).toBeNull();
  });

  it('reads nothing without the person’s key, and says they need to sign in', async () => {
    const subject = await person();
    delegated = false;
    const { handle, minted, requests } = harness(reads);
    await handle({ payload: { subject } });

    expect(minted).toEqual([]);
    expect(requests).toEqual([]);
    const { row } = await briefingOf(subject);
    expect(row?.lastError).toBe('needs-sign-in');
    expect(row?.content).toBeNull();
  });

  it('does nothing for someone who turned their briefing off', async () => {
    const subject = await person();
    await patchBriefingPrefs(subject, { enabled: false });
    const { handle, minted } = harness(reads);
    await handle({ payload: { subject } });

    expect(minted).toEqual([]);
    expect((await getDataStore().briefings.get(subject))?.content ?? null).toBeNull();
  });

  it('leaves the old briefing standing when the model hands over nothing readable', async () => {
    const subject = await person();
    await harness(reads).handle({ payload: { subject } });
    const before = await briefingOf(subject);

    const { handle } = harness((request) => {
      const tools = (request.tools ?? []).map((tool) => tool.name);
      if (tools.includes(WRITE_BRIEFING_TOOL)) return says('Here is your briefing.');
      return reads(request);
    });
    await handle({ payload: { subject } });

    const after = await briefingOf(subject);
    expect(after.row?.lastError).toBe('unreadable');
    expect(after.row?.runningSince).toBeNull();
    expect(after.document).toEqual(before.document);
  });

  it('stops a digest that keeps calling tools and takes its report', async () => {
    const subject = await person();
    await patchBriefingPrefs(subject, { excludedConnectors: ['microsoft'] });
    const { handle, toolCalls, requests } = harness((request) => {
      const tools = (request.tools ?? []).map((tool) => tool.name);
      if (tools.includes(WRITE_BRIEFING_TOOL)) return calls(WRITE_BRIEFING_TOOL, DOCUMENT);
      // Told to wrap up, it may call none of its tools.
      if (request.toolChoice === 'none') return says('What I found so far.');
      return calls('jira_search_issues');
    });
    await handle({ payload: { subject } });

    expect(toolCalls).toHaveLength(8);
    // The list it was given stays as it was: its thinking is signed against it.
    const lists = requests
      .map((request) => request.tools.map((tool) => tool.name))
      .filter((names) => !names.includes(WRITE_BRIEFING_TOOL));
    expect(new Set(lists.map((names) => names.join()))).toEqual(new Set(['jira_search_issues']));
    const digests = await getDataStore().briefings.listDigests(subject);
    expect(fakeOpen(digests[0].content)).toBe('What I found so far.');
  });

  it('lets the meetings digest read up to 24 notes and transcripts', async () => {
    const subject = await person();
    TOOLS.push(...ZOOM_TOOLS.map((name) => ({ name, kind: 'read' as const })));
    await patchBriefingPrefs(subject, { excludedConnectors: ['jira', 'microsoft'] });
    const { handle, toolCalls } = harness((request) => {
      const tools = (request.tools ?? []).map((tool) => tool.name);
      if (tools.includes(WRITE_BRIEFING_TOOL)) return calls(WRITE_BRIEFING_TOOL, DOCUMENT);
      if (request.toolChoice === 'none') return says('What the meetings decided.');
      return calls('zoom_get_transcript');
    });
    try {
      await handle({ payload: { subject } });
    } finally {
      TOOLS.splice(-ZOOM_TOOLS.length);
    }
    expect(toolCalls).toHaveLength(24);
  });

  it('uses the model the organization picked for briefings, never the person’s chat model', async () => {
    const subject = await person();
    await patchChatModelPrefs(subject, { modelId: randomUUID() });
    const first = harness(reads);
    await first.handle({ payload: { subject } });
    expect(first.models).toEqual([null]);

    const modelId = randomUUID();
    await setOrgSettings({ briefingModelId: modelId });
    const second = harness(reads);
    await second.handle({ payload: { subject } });
    expect(second.models).toEqual([modelId]);
  });

  it('always comes with something to read to someone who has it read aloud', async () => {
    const subject = await person();
    await patchBriefingPrefs(subject, { readAloud: true });
    // This model leaves the script out.
    await harness(reads).handle({ payload: { subject } });
    expect((await briefingOf(subject)).document?.spoken).toContain(
      'Reply to Grace about the budget.'
    );
  });

  it('says where a person away from the zone they keep is, and what time it is there', async () => {
    const subject = await person();
    await patchAccountPrefs(subject, { timeZone: 'America/Los_Angeles' });
    await patchBriefingPrefs(subject, { timeZone: 'Asia/Tokyo' });
    const { handle, requests } = harness(reads);
    await handle({ payload: { subject } });
    expect(JSON.stringify(requests.at(-1)?.system)).toContain(
      'They keep America/Los_Angeles time but are in Asia/Tokyo at the moment'
    );
  });

  describe('a redraft', () => {
    const markDone = async (subject: string, title: string) => {
      const id = randomUUID();
      await getDataStore().briefings.addDone({
        id,
        subject,
        content: fakeSeal(JSON.stringify({ title, detail: null })),
        doneAt: new Date(),
      });
      return id;
    };

    it('is one model call that reads no connector and keeps when the briefing was written', async () => {
      const subject = await person();
      await harness(reads).handle({ payload: { subject } });
      const before = await briefingOf(subject);
      const id = await markDone(subject, 'Reply to Grace about the budget');

      const { redraft, requests, minted, toolCalls } = harness(() =>
        calls(WRITE_BRIEFING_TOOL, { ...DOCUMENT, lead: undefined })
      );
      await redraft({ payload: { subject } });

      expect(requests).toHaveLength(1);
      expect(minted).toEqual([]);
      expect(toolCalls).toEqual([]);
      const told = JSON.stringify(requests[0].messages);
      expect(told).toContain('Report from jira_search_issues');
      expect(told).toContain('Reply to Grace about the budget: marked done');
      expect(told).toContain('<briefing>');

      const after = await briefingOf(subject);
      expect(after.document?.lead).toBeNull();
      expect(after.document?.doneIds).toEqual([id]);
      expect(after.row?.generatedAt).toEqual(before.row?.generatedAt);
    });

    it('asks nothing of the model when the briefing already knows what is done', async () => {
      const subject = await person();
      await harness(reads).handle({ payload: { subject } });
      const untouched = harness(reads);
      await untouched.redraft({ payload: { subject } });
      expect(untouched.requests).toEqual([]);

      await markDone(subject, 'Reply to Grace about the budget');
      await untouched.redraft({ payload: { subject } });
      await untouched.redraft({ payload: { subject } });
      expect(untouched.requests).toHaveLength(1);
    });

    it('writes a script for someone who now has their briefing read aloud', async () => {
      const subject = await person();
      await harness(reads).handle({ payload: { subject } });
      expect((await briefingOf(subject)).document?.spoken).toBeNull();

      await patchBriefingPrefs(subject, { readAloud: true });
      const { redraft, requests } = harness(() =>
        calls(WRITE_BRIEFING_TOOL, { ...DOCUMENT, spoken: 'Start with Grace.' })
      );
      await redraft({ payload: { subject } });
      await redraft({ payload: { subject } });
      expect(requests).toHaveLength(1);
      expect(JSON.stringify(requests[0].tools)).toContain('"spoken"');
      expect((await briefingOf(subject)).document?.spoken).toBe('Start with Grace.');
    });

    it('says nothing done, on the page or aloud, when the model hands it back anyway', async () => {
      const subject = await person();
      await patchBriefingPrefs(subject, { readAloud: true });
      const { lead } = DOCUMENT;
      await harness(reads).handle({ payload: { subject } });
      await getDataStore().briefings.addDone({
        id: randomUUID(),
        subject,
        content: fakeSeal(JSON.stringify({ title: lead.title, detail: lead.why })),
        doneAt: new Date(),
      });
      const { redraft } = harness(() =>
        calls(WRITE_BRIEFING_TOOL, { ...DOCUMENT, spoken: `First, ${lead.title}.` })
      );
      await redraft({ payload: { subject } });
      const { document } = await briefingOf(subject);
      expect(document?.lead).toBeNull();
      expect(document?.spoken).toBeTruthy();
      expect(document?.spoken).not.toContain(lead.title);
    });

    it('is on the ledger as briefing, off the person’s limits', async () => {
      const subject = await person();
      await harness(reads).handle({ payload: { subject } });
      await markDone(subject, 'Reply to Grace about the budget');
      await harness(reads).redraft({ payload: { subject } });
      expect(
        await getDataStore().tokenLimits.spentSince(subject, new Date(Date.now() - 60_000))
      ).toEqual([]);
    });
  });

  it('tells the next full briefing what is done, and forgets what was done long ago', async () => {
    const subject = await person();
    const old = new Date(Date.now() - 20 * 24 * 60 * 60_000);
    for (const [title, doneAt] of [
      ['Sign the lease', new Date()],
      ['Book the offsite', old],
    ] as const) {
      await getDataStore().briefings.addDone({
        id: randomUUID(),
        subject,
        content: fakeSeal(JSON.stringify({ title, detail: null })),
        doneAt,
      });
    }
    const { handle, requests } = harness(reads);
    await handle({ payload: { subject } });
    const told = JSON.stringify(requests.at(-1)?.messages);
    expect(told).toContain('Sign the lease');
    expect(told).not.toContain('Book the offsite');
    expect(await getDataStore().briefings.listDone(subject, new Date(0))).toHaveLength(1);
  });
});
