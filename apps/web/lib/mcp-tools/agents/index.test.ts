/**
 * The agents tools' contract: access resolves through resolveAgentAccess
 * (owner or grantee — someone with neither reads an agentId as not-found),
 * the definition-editing tools refuse agent-run callers and
 * enabled:true, writes are confirm-gated dry runs by default, and batch
 * knowledge operations report per-entry results.
 */

jest.mock('@renkei/db', () => ({
  ...jest.requireActual('@renkei/db'),
  getDataStore: jest.fn(),
}));
jest.mock('@/lib/agents/store', () => ({ listAgents: jest.fn() }));
jest.mock('@/lib/connectors/connected-instances', () => ({ connectedInstances: jest.fn() }));
jest.mock('@/lib/agents/access-grants', () => ({
  resolveAgentAccess: jest.fn(),
  listAgentsManagedBy: jest.fn(async () => []),
}));
jest.mock('@/lib/identity', () => ({
  getIdentityEmail: jest.fn(async () => ({ ok: true, val: 'alice@example.com' })),
}));
jest.mock('@/lib/agents/save', () => ({ saveAgent: jest.fn() }));
jest.mock('@/lib/agents/bot-scripts', () => ({ botScriptsOffered: jest.fn(async () => true) }));
jest.mock('@renkei/settings', () => {
  const actual = jest.requireActual<typeof import('@renkei/settings')>('@renkei/settings');
  return {
    ...actual,
    getOrgSettings: jest.fn(async () => ({ ok: true, val: actual.DEFAULT_ORG_SETTINGS })),
  };
});
jest.mock('@/lib/agents/trigger-summary', () => ({ triggerSummary: jest.fn(() => 'on demand') }));
jest.mock('@/lib/agents/runs-view', () => ({
  listRunsForOwner: jest.fn(),
  getRunForOwner: jest.fn(),
}));
jest.mock('@/lib/agents/run-debug', () => ({ renderRunDebugMarkdown: jest.fn(() => 'DEBUG MD') }));
jest.mock('@/lib/agents/agent-usage', () => {
  const zero = { today: 0, yesterday: 0, week: 0, month: 0, quarter: 0, year: 0, allTime: 0 };
  const ZERO_TOKEN_USAGE = { input: zero, output: zero, cacheRead: zero, cacheWrite: zero };
  return {
    ZERO_TOKEN_USAGE,
    getAgentTokenUsage: jest.fn(async () => ZERO_TOKEN_USAGE),
    getAgentToolUsage: jest.fn(async () => []),
    getRunTokenUsage: jest.fn(async () => []),
    getTokenUsageByAgent: jest.fn(async () => ({})),
    getTokenUsageByModel: jest.fn(async () => []),
    getTokenUsageByRun: jest.fn(async () => ({})),
    sumRunTotals: (
      rows: {
        input: number;
        output: number;
        cacheRead: number;
        cacheWrite: number;
        calls: number;
      }[]
    ) =>
      rows.reduce(
        (sum, row) => ({
          input: sum.input + row.input,
          output: sum.output + row.output,
          cacheRead: sum.cacheRead + row.cacheRead,
          cacheWrite: sum.cacheWrite + row.cacheWrite,
          calls: sum.calls + row.calls,
        }),
        { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 }
      ),
  };
});
jest.mock('@/lib/agents/agent-notes', () => ({
  MAX_AGENT_NOTE_CHARS: 50_000,
  MAX_AGENT_NOTE_TITLE_CHARS: 200,
  listAgentNotes: jest.fn(),
  createAgentNote: jest.fn(),
  updateAgentNote: jest.fn(),
  deleteAgentNote: jest.fn(),
  // The real rule for a person's bot: the owner's recorded email.
  noteOwnerOf: jest.fn(async (subject: string) => {
    const identity = jest.requireMock<{ getIdentityEmail: jest.Mock }>('@/lib/identity');
    const email = await identity.getIdentityEmail(subject);
    return email.ok ? email.val : null;
  }),
}));
jest.mock('@/lib/mcp-tools/tool-catalog', () => ({ listAvailableTools: jest.fn() }));
jest.mock('@/lib/agents/approvals', () => ({
  listPendingApprovals: jest.fn(async () => []),
  decideApproval: jest.fn(),
  listPendingQuestions: jest.fn(async () => []),
  answerQuestion: jest.fn(),
}));
jest.mock('@renkei/queue', () => ({
  agentJobsQueue: () => ({ producer: { enqueue: jest.fn() } }),
}));
jest.mock('@renkei/agents/runs', () => ({
  createAgentRun: jest.fn(),
  findInProgressRun: jest.fn(),
  resumeAgentRun: jest.fn(),
}));
jest.mock('@/lib/agents/run-cancellation', () => ({ requestRunCancellation: jest.fn() }));
jest.mock('@/lib/agents/run-halt', () => ({
  MAX_HALTED_PER_REQUEST: 500,
  findHaltCandidate: jest.fn(async () => null),
  haltStuckRuns: jest.fn(),
}));
jest.mock('@renkei/agents/memory', () => ({
  readAgentMemory: jest.fn(async () => ({ summary: null, entries: [] })),
  renderAgentKnowledgeNotes: jest.fn(async () => ''),
  renderAgentMemory: jest.fn(() => ''),
  countAgentMemory: jest.fn(async () => ({ entries: 0, hasSummary: false })),
  forgetAgentMemory: jest.fn(async () => ({
    entriesDeleted: 0,
    summaryCleared: false,
    missingIds: [],
  })),
}));

import type { McpServer } from '@modelcontextprotocol/server';
import { registerAgentTools } from './index';
import type { MCPToolContext } from '../common';
import { INSTRUCTION_SECTIONS } from '@renkei/agents';

const { getDataStore: mockGetDataStore } = jest.requireMock<{
  getDataStore: jest.Mock;
}>('@renkei/db');
const storeMock = jest.requireMock<{ listAgents: jest.Mock }>('@/lib/agents/store');
const accessGrantsMock = jest.requireMock<{
  resolveAgentAccess: jest.Mock;
  listAgentsManagedBy: jest.Mock;
}>('@/lib/agents/access-grants');
const identityMock = jest.requireMock<{ getIdentityEmail: jest.Mock }>('@/lib/identity');
const instancesMock = jest.requireMock<{ connectedInstances: jest.Mock }>(
  '@/lib/connectors/connected-instances'
);
const saveMock = jest.requireMock<{ saveAgent: jest.Mock }>('@/lib/agents/save');
const runsMock = jest.requireMock<{ listRunsForOwner: jest.Mock; getRunForOwner: jest.Mock }>(
  '@/lib/agents/runs-view'
);
const scriptsMock = jest.requireMock<{ botScriptsOffered: jest.Mock }>('@/lib/agents/bot-scripts');
const catalogMock = jest.requireMock<{ listAvailableTools: jest.Mock }>(
  '@/lib/mcp-tools/tool-catalog'
);
const approvalsMock = jest.requireMock<{
  listPendingApprovals: jest.Mock;
  decideApproval: jest.Mock;
  listPendingQuestions: jest.Mock;
  answerQuestion: jest.Mock;
}>('@/lib/agents/approvals');
const runNowMock = jest.requireMock<{ createAgentRun: jest.Mock; findInProgressRun: jest.Mock }>(
  '@renkei/agents/runs'
);
const memoryMock = jest.requireMock<{
  readAgentMemory: jest.Mock;
  countAgentMemory: jest.Mock;
  forgetAgentMemory: jest.Mock;
}>('@renkei/agents/memory');
const notesMock = jest.requireMock<{
  listAgentNotes: jest.Mock;
  createAgentNote: jest.Mock;
  updateAgentNote: jest.Mock;
  deleteAgentNote: jest.Mock;
}>('@/lib/agents/agent-notes');
const cancelMock = jest.requireMock<{ requestRunCancellation: jest.Mock }>(
  '@/lib/agents/run-cancellation'
);
const haltMock = jest.requireMock<{ findHaltCandidate: jest.Mock; haltStuckRuns: jest.Mock }>(
  '@/lib/agents/run-halt'
);
const usageMock = jest.requireMock<{
  getAgentTokenUsage: jest.Mock;
  getAgentToolUsage: jest.Mock;
  getRunTokenUsage: jest.Mock;
  getTokenUsageByAgent: jest.Mock;
  getTokenUsageByModel: jest.Mock;
  getTokenUsageByRun: jest.Mock;
}>('@/lib/agents/agent-usage');

type Handler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}>;

/** The registered schema/description of each tool, by name. */
const configs = new Map<string, { description?: string; inputSchema?: unknown }>();

function registerAll(context: Partial<MCPToolContext>): Map<string, Handler> {
  const handlers = new Map<string, Handler>();
  configs.clear();
  const server = {
    registerTool: (
      name: string,
      config: { description?: string; inputSchema?: unknown },
      handler: Handler
    ) => {
      handlers.set(name, handler);
      configs.set(name, config);
    },
  };
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  registerAgentTools(server as unknown as McpServer, {
    accountId: 'account-1',
    siteUrl: '',
    apiBaseUrl: '',
    jiraAuth: null,
    maxJqlResults: 100,
    subject: 'auth0|alice',
    userEmail: 'alice@example.com',
    ...context,
  });
  return handlers;
}

/**
 * The data store the tools read through: `rows` are the agents chained
 * after the one asked about, `row` the run a run id resolves to.
 */
function stubDb(
  options: {
    rows?: { id: string; name: string }[];
    row?: { agent_id: string; trigger_kind?: string };
  } = {}
): void {
  const { row } = options;
  mockGetDataStore.mockReturnValue({
    agents: { listChainedAfter: async () => options.rows ?? [] },
    agentRuns: {
      findRunAgent: async (runId: string) => (row ? { id: runId, agentId: row.agent_id } : null),
      findRunOrigin: async () =>
        row ? { agentId: row.agent_id, triggerKind: row.trigger_kind ?? 'manual' } : null,
    },
  });
}

const NO_SERVERS: string[] = [];

const AGENT = {
  id: 'agent-1',
  name: 'Triage',
  description: 'Sorts tickets.',
  descriptionStatus: 'ok',
  reviewNotes: null,
  instructions: '## Goal\n\nSort new tickets.',
  tools: ['jira_search_issues', 'jira_add_comment'],
  revision: 1,
  llmModelId: null,
  enabled: true,
  guardrails: 'Never invent numbers.',
  canAskQuestions: false,
  allowedActions: [],
  connectorInstances: NO_SERVERS,
  teammates: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  triggers: [],
};

/** An owner connected to two Mirth servers. */
const TWO_SERVERS = new Map([
  [
    'mirth',
    [
      { key: 'mirth:east', label: 'East' },
      { key: 'mirth:west', label: 'West' },
    ],
  ],
]);

/** Minimal wire-valid instructions for create/update payloads. */
const INSTRUCTIONS = '## Goal\n\nDo the thing.';
/** What saveAgent hands back as `normalized` for a payload built from INSTRUCTIONS. */
const NORMALIZED = {
  name: 'X',
  instructions: INSTRUCTIONS,
  tools: [],
  triggers: [],
  enabled: false,
  guardrails: null,
  canAskQuestions: false,
  allowedActions: [],
};

/** The AgentAccess shape resolveAgentAccess returns for the caller's own agent. */
const ownerAccess = (agent: unknown) => ({
  agent,
  ownerSubject: 'auth0|alice',
  viewerIsOwner: true,
  grant: null,
});

beforeEach(() => {
  jest.clearAllMocks();
  stubDb();
  usageMock.getTokenUsageByRun.mockResolvedValue({});
  usageMock.getRunTokenUsage.mockResolvedValue([]);
  usageMock.getTokenUsageByAgent.mockResolvedValue({});
  usageMock.getTokenUsageByModel.mockResolvedValue([]);
  usageMock.getAgentToolUsage.mockResolvedValue([]);
  accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(AGENT));
  instancesMock.connectedInstances.mockResolvedValue(new Map());
  accessGrantsMock.listAgentsManagedBy.mockResolvedValue([]);
  identityMock.getIdentityEmail.mockResolvedValue({ ok: true, val: 'alice@example.com' });
});

test('the definition-editing tools refuse agent-run callers', async () => {
  const handlers = registerAll({ agent: { agentId: 'agent-9' } });
  for (const name of ['agent_create', 'agent_update']) {
    const result = await handlers.get(name)!({
      agentId: 'agent-1',
      name: 'X',
      instructions: INSTRUCTIONS,
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Bot runs cannot edit bot definitions');
  }
  expect(saveMock.saveAgent).not.toHaveBeenCalled();
});

test('agent_get returns the exact definition as raw JSON — no prose, no fence', async () => {
  const handlers = registerAll({});
  const result = await handlers.get('agent_get')!({ agentId: 'agent-1' });
  expect(result.isError).toBeUndefined();
  const parsed = JSON.parse(result.content[0]?.text ?? '');
  expect(parsed).toMatchObject({
    agentId: 'agent-1',
    enabled: true,
    name: 'Triage',
    guardrails: 'Never invent numbers.',
    instructions: '## Goal\n\nSort new tickets.',
    tools: ['jira_search_issues', 'jira_add_comment'],
  });
  expect(parsed).not.toHaveProperty('steps');
});

test('agent_get_description renders the readable view without the definition', async () => {
  const handlers = registerAll({});
  const result = await handlers.get('agent_get_description')!({ agentId: 'agent-1' });
  expect(result.isError).toBeUndefined();
  const text = result.content[0]?.text ?? '';
  expect(text).toContain('Triage — ON (agentId: agent-1)');
  expect(text).toContain('Standing guardrails:');
  // The instructions verbatim and the tool selection, not a step outline.
  expect(text).toContain('Instructions:\n## Goal\n\nSort new tickets.');
  expect(text).toContain('- jira_add_comment');
  expect(text).toContain('Staged changes: wait for you to accept them');
  expect(text).not.toContain('renkei-agent');
});

describe('the servers a bot is kept to', () => {
  const MIRTH_AGENT = { ...AGENT, tools: ['mirth_channel_status'] };

  beforeEach(() => {
    instancesMock.connectedInstances.mockResolvedValue(TWO_SERVERS);
    saveMock.saveAgent.mockResolvedValue({
      outcome: 'saved',
      agentId: 'agent-1',
      apiKeys: [],
      normalized: { ...NORMALIZED, name: 'Triage', enabled: true },
    });
  });

  it('the description says which servers it may reach, by the key a patch takes', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(
      ownerAccess({ ...MIRTH_AGENT, connectorInstances: ['mirth:east'] })
    );
    const handlers = registerAll({});
    const text =
      (await handlers.get('agent_get_description')!({ agentId: 'agent-1' })).content[0]?.text ?? '';
    expect(text).toContain('- East (mirth:east): may reach');
    expect(text).toContain('- West (mirth:west): kept away from');
  });

  it('says nothing of servers for a bot with no tool of theirs', async () => {
    const handlers = registerAll({});
    const text =
      (await handlers.get('agent_get_description')!({ agentId: 'agent-1' })).content[0]?.text ?? '';
    expect(text).not.toContain('Servers and orgs');
  });

  it('a patch takes a server away and saves the ones left', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(MIRTH_AGENT));
    const handlers = registerAll({});
    const result = await handlers.get('agent_patch')!({
      agentId: 'agent-1',
      removeServers: ['mirth:west'],
      confirm: true,
    });
    expect(result.isError).toBeUndefined();
    expect(saveMock.saveAgent).toHaveBeenCalledWith(
      'auth0|alice',
      expect.objectContaining({
        draft: expect.objectContaining({ connectorInstances: ['mirth:east'] }),
      }),
      expect.anything()
    );
  });

  it('a patch refuses to take the last server away, and saves nothing', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(
      ownerAccess({ ...MIRTH_AGENT, connectorInstances: ['mirth:east'] })
    );
    const handlers = registerAll({});
    const result = await handlers.get('agent_patch')!({
      agentId: 'agent-1',
      removeServers: ['mirth:east'],
      confirm: true,
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('the last one');
    expect(saveMock.saveAgent).not.toHaveBeenCalled();
  });

  it('a patch refuses a server the owner is not connected to', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(MIRTH_AGENT));
    const handlers = registerAll({});
    const result = await handlers.get('agent_patch')!({
      agentId: 'agent-1',
      removeServers: ['mirth:north'],
      confirm: true,
    });
    expect(result.isError).toBe(true);
    expect(saveMock.saveAgent).not.toHaveBeenCalled();
  });

  it('a patch that names no servers leaves the list as it was', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(
      ownerAccess({ ...MIRTH_AGENT, connectorInstances: ['mirth:east'] })
    );
    const handlers = registerAll({});
    await handlers.get('agent_patch')!({ agentId: 'agent-1', name: 'Triage 2', confirm: true });
    expect(saveMock.saveAgent).toHaveBeenCalledWith(
      'auth0|alice',
      expect.objectContaining({
        draft: expect.objectContaining({ connectorInstances: ['mirth:east'] }),
      }),
      expect.anything()
    );
  });
});

test('read, knowledge, and memory tools stay available to agent-run callers', async () => {
  storeMock.listAgents.mockResolvedValue([AGENT]);
  const handlers = registerAll({ agent: { agentId: 'agent-9' } });
  const result = await handlers.get('agent_list')!({});
  expect(result.isError).toBeUndefined();
  expect(result.content[0]?.text).toContain('Triage');
});

test('enabled:true is refused outright on create and update', async () => {
  const handlers = registerAll({});
  for (const name of ['agent_create', 'agent_update']) {
    const result = await handlers.get(name)!({
      agentId: 'agent-1',
      name: 'X',
      instructions: INSTRUCTIONS,
      enabled: true,
      confirm: true,
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('builder');
  }
  expect(saveMock.saveAgent).not.toHaveBeenCalled();
});

test('agent_create without confirm is a dry run that persists nothing', async () => {
  saveMock.saveAgent.mockResolvedValue({
    outcome: 'valid-dry-run',
    normalized: NORMALIZED,
  });
  const handlers = registerAll({});
  const result = await handlers.get('agent_create')!({ name: 'X', instructions: INSTRUCTIONS });
  expect(result.isError).toBeUndefined();
  expect(result.content[0]?.text).toContain('Nothing was saved');
  expect(saveMock.saveAgent).toHaveBeenCalledWith(
    'auth0|alice',
    expect.objectContaining({ draft: expect.objectContaining({ enabled: false }) }),
    expect.objectContaining({ dryRun: true })
  );
});

test('agent_create with confirm persists disabled and reports the id', async () => {
  saveMock.saveAgent.mockResolvedValue({
    outcome: 'saved',
    agentId: 'agent-new',
    apiKeys: [],
    descriptionPending: true,
    normalized: NORMALIZED,
  });
  const handlers = registerAll({});
  const result = await handlers.get('agent_create')!({
    name: 'X',
    instructions: INSTRUCTIONS,
    confirm: true,
  });
  expect(result.isError).toBeUndefined();
  expect(result.content[0]?.text).toContain('agent-new');
  expect(result.content[0]?.text).toContain('DISABLED');
  expect(saveMock.saveAgent).toHaveBeenCalledWith(
    'auth0|alice',
    expect.anything(),
    expect.objectContaining({ dryRun: false })
  );
});

test('agent_update keeps an already-enabled bot on, unless keepEnabled:false', async () => {
  saveMock.saveAgent.mockResolvedValue({
    outcome: 'saved',
    agentId: 'agent-1',
    apiKeys: [],
    descriptionPending: true,
    normalized: { ...NORMALIZED, enabled: true },
  });
  const handlers = registerAll({});
  await handlers.get('agent_update')!({
    agentId: 'agent-1',
    name: 'X',
    instructions: INSTRUCTIONS,
    confirm: true,
  });
  expect(saveMock.saveAgent).toHaveBeenLastCalledWith(
    'auth0|alice',
    expect.objectContaining({ draft: expect.objectContaining({ enabled: true }) }),
    expect.objectContaining({ agentId: 'agent-1' })
  );

  await handlers.get('agent_update')!({
    agentId: 'agent-1',
    name: 'X',
    instructions: INSTRUCTIONS,
    keepEnabled: false,
    confirm: true,
  });
  expect(saveMock.saveAgent).toHaveBeenLastCalledWith(
    'auth0|alice',
    expect.objectContaining({ draft: expect.objectContaining({ enabled: false }) }),
    expect.anything()
  );
});

test('validation issues come back as per-path lines, nothing saved', async () => {
  saveMock.saveAgent.mockResolvedValue({
    outcome: 'invalid',
    issues: [{ path: 'instructions', message: 'Write the instructions' }],
  });
  const handlers = registerAll({});
  const result = await handlers.get('agent_update')!({
    agentId: 'agent-1',
    name: 'X',
    instructions: INSTRUCTIONS,
    confirm: true,
  });
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('instructions: Write the instructions');
});

test("someone else's agentId reads as not-found on every agent-scoped tool", async () => {
  accessGrantsMock.resolveAgentAccess.mockResolvedValue(null);
  const handlers = registerAll({});
  for (const name of [
    'agent_get',
    'agent_runs_list',
    'agent_memory_list',
    'agent_memory_forget',
    'agent_knowledge_list',
    'agent_knowledge_remove',
  ]) {
    const result = await handlers.get(name)!({
      agentId: 'not-mine',
      noteIds: ['n1'],
      entryIds: ['m1'],
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('No bot of yours');
  }
});

test('agent_knowledge_write reports per-entry results — one failure does not void the rest', async () => {
  notesMock.createAgentNote
    .mockResolvedValueOnce({ noteId: 'n-1' })
    .mockResolvedValueOnce('EMBEDDINGS_OFF');
  const handlers = registerAll({});
  const result = await handlers.get('agent_knowledge_write')!({
    agentId: 'agent-1',
    notes: [
      { title: 'Policy', content: 'Always escalate P1.' },
      { title: 'Format', content: 'Use the CIO template.' },
    ],
  });
  expect(result.isError).toBeUndefined();
  expect(result.content[0]?.text).toContain('1/2');
  expect(result.content[0]?.text).toContain('noteId: n-1');
  expect(result.content[0]?.text).toContain('embedding provider');
  expect(notesMock.createAgentNote).toHaveBeenCalledTimes(2);
});

test("no note is written onto the organization's bot from a chat or a task: its notes are an admin's, on its page", async () => {
  accessGrantsMock.resolveAgentAccess.mockResolvedValue({
    ...ownerAccess(AGENT),
    ownerSubject: 'org:bots',
  });
  const handlers = registerAll({});
  const written = await handlers.get('agent_knowledge_write')!({
    agentId: 'agent-1',
    notes: [{ title: 'Ada', content: 'Ada asked about her leave.' }],
  });
  expect(written.isError).toBe(true);
  expect(written.content[0]?.text).toContain('Nothing was saved.');
  expect(notesMock.createAgentNote).not.toHaveBeenCalled();

  const rewritten = await handlers.get('agent_knowledge_update')!({
    agentId: 'agent-1',
    noteId: 'n-1',
    content: 'Ada asked about her leave.',
  });
  expect(rewritten.isError).toBe(true);
  expect(notesMock.updateAgentNote).not.toHaveBeenCalled();
});

test('agent_knowledge_write with every entry failing is an error result', async () => {
  notesMock.createAgentNote.mockResolvedValue('EMBEDDINGS_OFF');
  const handlers = registerAll({});
  const result = await handlers.get('agent_knowledge_write')!({
    agentId: 'agent-1',
    notes: [{ title: 'Policy', content: 'X' }],
  });
  expect(result.isError).toBe(true);
});

test('agent_knowledge_update carries omitted fields over from the stored note', async () => {
  notesMock.listAgentNotes.mockResolvedValue([
    {
      noteId: 'n-1',
      title: 'Old title',
      content: 'Old content',
      authoredBy: 'user',
      sourceAt: null,
    },
  ]);
  notesMock.updateAgentNote.mockResolvedValue('OK');
  const handlers = registerAll({});
  const result = await handlers.get('agent_knowledge_update')!({
    agentId: 'agent-1',
    noteId: 'n-1',
    content: 'New content',
  });
  expect(result.isError).toBeUndefined();
  expect(notesMock.updateAgentNote).toHaveBeenCalledWith(
    expect.objectContaining({
      title: 'Old title',
      content: 'New content',
      ownerEmail: 'alice@example.com',
    })
  );
});

test('agent_run_get resolves the run to its bot and renders the debug markdown', async () => {
  stubDb({ row: { agent_id: 'agent-1' } });
  runsMock.getRunForOwner.mockResolvedValue({ id: 'run-1', attempts: [] });
  const handlers = registerAll({});
  const result = await handlers.get('agent_run_get')!({
    runId: '22222222-2222-4222-8222-222222222222',
  });
  expect(result.isError).toBeUndefined();
  // The debug markdown first, then the run's tokens from the ledger.
  expect(result.content[0]?.text).toBe(
    'DEBUG MD\n## Token usage\n\nNo model calls recorded for this run.'
  );
});

test('every bots tool fails closed without a subject', async () => {
  storeMock.listAgents.mockResolvedValue([AGENT]);
  const handlers = registerAll({ subject: undefined });
  for (const [name, handler] of handlers) {
    const result = await handler({
      agentId: 'agent-1',
      runId: 'run-1',
      name: 'X',
      instructions: INSTRUCTIONS,
      text: 'do something useful',
      notes: [{ title: 'T', content: 'C' }],
      noteIds: ['n-1'],
      noteId: 'n-1',
      content: 'C',
    });
    expect(result.isError).toBe(true);
    expect(`${name}: ${result.content[0]?.text ?? ''}`).toContain('no recorded identity');
  }
});

/** A catalog entry, with the two things a step author actually needs. */
const catalogTool = (
  name: string,
  connector: string,
  kind: 'read' | 'act',
  description: string,
  extra: { appOnly?: boolean } = {}
) => ({
  name,
  connector,
  kind,
  title: `${connector} · ${kind === 'act' ? 'Act' : 'Read'} — ${name}`,
  description,
  appOnly: extra.appOnly === true,
  outcomes: {
    success: { label: 'It worked' },
    failures: [
      { code: 'not-found', label: 'Missing', description: 'x', retriable: true },
      { code: 'other', label: 'Anything else', description: 'x', retriable: true },
    ],
  },
});

const CATALOG = [
  catalogTool('outlook_send_mail', 'outlook', 'act', 'Send an email as yourself.'),
  catalogTool('outlook_list_messages', 'outlook', 'read', 'List messages in a folder.'),
  catalogTool('jira_create_issue', 'jira', 'act', 'Create a Jira issue.'),
  catalogTool('jira_create_issue_preview', 'jira', 'act', 'A card only.', { appOnly: true }),
];

describe('agent_list_tools', () => {
  beforeEach(() => {
    catalogMock.listAvailableTools.mockResolvedValue(CATALOG);
  });

  it('names the whole vocabulary by connector when nothing is filtered', async () => {
    const handlers = registerAll({});
    const text = (await handlers.get('agent_list_tools')!({})).content[0]?.text ?? '';

    // Names, not descriptions: what a tool selection has to get exactly right, without
    // the wall of prose for a catalog this size.
    expect(text).toContain('3 skills your bots can use, across 2 connectors:');
    expect(text).toContain('outlook (2):');
    expect(text).toContain('outlook_send_mail, outlook_list_messages');
    expect(text).toContain('jira (1):');
    expect(text).not.toContain('Send an email as yourself.');
  });

  it('leaves out the tools only a preview card can call', async () => {
    const handlers = registerAll({});
    const text = (await handlers.get('agent_list_tools')!({})).content[0]?.text ?? '';

    // The model never sees them, so an author must not be told to give an
    // agent one.
    expect(text).not.toContain('jira_create_issue_preview');
  });

  it('gives the full description, and says an act is staged, once filtered', async () => {
    const handlers = registerAll({});
    const text =
      (await handlers.get('agent_list_tools')!({ connector: 'outlook', kind: 'act' })).content[0]
        ?.text ?? '';

    // Whether a tool reads or changes decides how the agent uses it: called
    // directly, or staged for acceptance.
    expect(text).toContain('- outlook_send_mail');
    expect(text).toContain(
      '[act — changes something; staged for acceptance] — Send an email as yourself.'
    );
    expect(text).not.toContain('outlook_list_messages');
  });

  it('reports each query separately, naming the one that matched nothing', async () => {
    const handlers = registerAll({});
    const text =
      (await handlers.get('agent_list_tools')!({ query: ['send', 'delete a repository'] }))
        .content[0]?.text ?? '';

    expect(text).toContain('"send" — 1 match(es):');
    expect(text).toContain('outlook_send_mail');
    expect(text).toContain('"delete a repository" — no match');
  });

  it('a search for a call every bot has says it is built in, rather than that nothing matched', async () => {
    const handlers = registerAll({});
    const text =
      (await handlers.get('agent_list_tools')!({ query: ['execute', 'bulk mail job'] })).content[0]
        ?.text ?? '';

    expect(text).toContain('"execute" — no match');
    expect(text).toContain('Built into every bot — not a skill to select in "tools":');
    expect(text).toContain('- execute_tools — run one JavaScript program');
    expect(text).not.toContain('- finish_run');
  });

  it('says nothing of programs where no sandbox runs them', async () => {
    scriptsMock.botScriptsOffered.mockResolvedValueOnce(false);
    const handlers = registerAll({});
    const searched =
      (await handlers.get('agent_list_tools')!({ query: 'execute' })).content[0]?.text ?? '';
    expect(searched).toBe('No skills matching "execute".');

    scriptsMock.botScriptsOffered.mockResolvedValueOnce(false);
    const overview = (await handlers.get('agent_list_tools')!({})).content[0]?.text ?? '';
    expect(overview).not.toContain('execute_tools');
    expect(overview).toContain('- HELPERS');
  });

  it('the overview says a bot can do its reading in one program, and hand a job to a helper', async () => {
    const handlers = registerAll({});
    const text = (await handlers.get('agent_list_tools')!({})).content[0]?.text ?? '';

    expect(text).toContain(
      '- PROGRAMS — every bot with a [read] tool has a built-in `execute_tools`'
    );
    expect(text).toContain('- HELPERS');
  });

  it('names the connectors you do have when one is asked for that you do not', async () => {
    const handlers = registerAll({});
    const result = await handlers.get('agent_list_tools')!({ connector: 'zoom' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('your connectors are jira, outlook');
  });

  it('says why the catalog is empty rather than answering with nothing', async () => {
    catalogMock.listAvailableTools.mockResolvedValue([]);
    const handlers = registerAll({});
    const text = (await handlers.get('agent_list_tools')!({})).content[0]?.text ?? '';

    expect(text).toContain('no connectors enabled');
  });
});

/**
 * How an agent works — autonomy inside limits, every change staged — is
 * not a skill, so a catalog built from registered tools cannot mention
 * it. Every place a caller learns what an agent can do has to say so
 * itself, or a model writes instructions that assume the agent just acts.
 */
describe('how bots work is discoverable', () => {
  /** The zod field description, wherever in the shape it sits. */
  type Zodish = { description?: string; _def?: { description?: string } } | undefined;
  const described = (tool: string, field: string): string => {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    const schema = configs.get(tool)?.inputSchema as { shape?: Record<string, Zodish> } | undefined;
    const entry = schema?.shape?.[field];
    return String(entry?.description ?? entry?._def?.description ?? '');
  };

  it('spells the instruction sections out on agent_create, agent_update and agent_patch', async () => {
    registerAll({});

    for (const tool of ['agent_create', 'agent_update', 'agent_patch']) {
      const instructions = described(tool, 'instructions');
      for (const section of INSTRUCTION_SECTIONS) {
        expect(instructions).toContain(`## ${section.heading}`);
      }
      expect(instructions).toContain('staged for acceptance');
    }
    expect(described('agent_create', 'allowedActions')).toContain('high risk');
  });

  it("is told by agent_list_tools, with the org's live limits", async () => {
    catalogMock.listAvailableTools.mockResolvedValue(CATALOG);
    const handlers = registerAll({});

    const text = (await handlers.get('agent_list_tools')!({})).content[0]?.text ?? '';

    expect(text).toContain('HARD LIMITS on every run: 150 tool calls and 30 minutes');
    expect(text).toContain('stage_actions');
    expect(text).toContain('ASK A PERSON');
  });

  it('names them even when the caller has no connectors at all', async () => {
    catalogMock.listAvailableTools.mockResolvedValue([]);
    const handlers = registerAll({});

    const text = (await handlers.get('agent_list_tools')!({})).content[0]?.text ?? '';

    expect(text).toContain('no connectors enabled');
    expect(text).toContain('stage_actions');
  });

  it('has no step-patching tool any more', () => {
    const handlers = registerAll({});
    expect(handlers.has('agent_patch_steps')).toBe(false);
  });
});

const PENDING = {
  cardId: 'card-1',
  runId: 'run-1',
  agentId: 'agent-1',
  agentName: 'Refund triage',
  title: 'Refund triage — wants to make 2 changes',
  summary: 'Refund Dana and note it on the ticket.',
  actions: [
    {
      tool: 'jira_refund_payment',
      args: { amount: 240, customer: 'Dana Lin' },
      reason: 'The order was never delivered',
    },
    { tool: 'jira_add_comment', args: { issueKey: 'OPS-1' }, reason: 'Record the refund' },
  ],
  raisedAt: '2026-08-28T09:00:00.000Z',
  waitingUntil: '2026-08-31T09:00:00.000Z',
};

describe('agent_approvals_list', () => {
  it('carries what a decision needs: the cardId, every staged action, and the time left', async () => {
    approvalsMock.listPendingApprovals.mockResolvedValue([PENDING]);
    jest.useFakeTimers().setSystemTime(new Date('2026-08-30T09:00:00.000Z'));
    const handlers = registerAll({});

    const text = (await handlers.get('agent_approvals_list')!({})).content[0]?.text ?? '';
    jest.useRealTimers();

    expect(text).toContain('1 batch(es) of staged changes waiting on you');
    expect(text).toContain('cardId: card-1');
    expect(text).toContain('2 staged action(s)');
    expect(text).toContain('Refund Dana and note it on the ticket.');
    expect(text).toContain('— The order was never delivered');
    expect(text).toContain('2. ');
    expect(text).toContain('"amount":240');
    expect(text).toContain('24h left before it times out');
    expect(text).toContain('agent_approval_decide');
  });

  it('says nothing is waiting rather than answering with an empty list', async () => {
    approvalsMock.listPendingApprovals.mockResolvedValue([]);
    const handlers = registerAll({});

    const text = (await handlers.get('agent_approvals_list')!({})).content[0]?.text ?? '';

    expect(text).toContain('Nothing is waiting on you');
  });
});

describe('agent_questions_list', () => {
  it('prints the FORM a question card asks with — a caller cannot see the card', async () => {
    approvalsMock.listPendingQuestions.mockResolvedValue([
      {
        cardId: 'card-2',
        runId: 'run-2',
        agentId: 'agent-2',
        agentName: 'Sunday Deep Sweep',
        title: 'Sunday Deep Sweep — has a question',
        message: 'Which issue tracks this?',
        form: [
          {
            kind: 'field',
            name: 'the issue key',
            label: 'Which issue tracks this?',
            type: 'text',
            required: true,
          },
          {
            kind: 'field',
            name: 'the comments',
            label: 'Which comments to post?',
            type: 'multi',
            required: false,
            options: ['decision 1', 'risk 2'],
          },
          {
            kind: 'field',
            name: 'the points',
            label: 'Story Points',
            type: 'number',
            required: false,
            min: 1,
            max: 13,
            key: 'customfield_10016',
          },
        ],
        raisedAt: '2026-08-28T09:00:00.000Z',
        waitingUntil: '2026-08-31T09:00:00.000Z',
      },
    ]);
    const handlers = registerAll({});

    const text = (await handlers.get('agent_questions_list')!({})).content[0]?.text ?? '';

    // The parameter to answer with, and enough of each field to answer it
    // without a rejected round trip.
    expect(text).toContain('`answers`');
    expect(text).toContain('"the issue key" — Which issue tracks this? (text) · required');
    expect(text).toContain('any of: decision 1 | risk 2');
    expect(text).toContain('number, min 1, max 13');
    // Where the answer is headed, so the step writing it needs no lookup.
    expect(text).toContain('writes to customfield_10016');
  });

  it('says nothing is waiting rather than answering with an empty list', async () => {
    approvalsMock.listPendingQuestions.mockResolvedValue([]);
    const handlers = registerAll({});

    const text = (await handlers.get('agent_questions_list')!({})).content[0]?.text ?? '';

    expect(text).toContain('Nothing is waiting on you');
  });
});

describe('agent_approval_decide', () => {
  beforeEach(() => {
    approvalsMock.decideApproval.mockReset();
  });

  it('REFUSES a bot run — staging exists so a person decides', async () => {
    // An agent that could accept its own staged changes makes staging
    // decorative. This is the single most important rule in this file.
    const handlers = registerAll({ agent: { agentId: 'agent-1' } });

    const result = await handlers.get('agent_approval_decide')!({
      cardId: 'card-1',
      decision: 'approve',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Bot runs cannot decide staged changes');
    expect(approvalsMock.decideApproval).not.toHaveBeenCalled();
  });

  it('reports where the run went, and that it was queued', async () => {
    approvalsMock.decideApproval.mockResolvedValue({
      outcome: 'decided',
      decision: 'approve',
      runId: 'run-1',
      resumed: true,
    });
    const handlers = registerAll({});

    const text =
      (await handlers.get('agent_approval_decide')!({ cardId: 'card-1', decision: 'approve' }))
        .content[0]?.text ?? '';

    expect(text).toContain('Accepted — the batch will be carried out');
    expect(text).toContain('Run run-1.');
    expect(text).toContain('queued to resume');
  });

  it('never calls a saved decision a failure when only the wake was lost', async () => {
    // The claim is durable and the sweep picks the run up; reporting an
    // error here would have the caller decide twice.
    approvalsMock.decideApproval.mockResolvedValue({
      outcome: 'decided',
      decision: 'decline',
      runId: 'run-1',
      resumed: false,
    });
    const handlers = registerAll({});

    const result = await handlers.get('agent_approval_decide')!({
      cardId: 'card-1',
      decision: 'decline',
    });

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain('resume automatically within a few minutes');
  });

  it('says who got there first rather than overwriting a standing decision', async () => {
    approvalsMock.decideApproval.mockResolvedValue({
      outcome: 'already-decided',
      status: 'expired',
    });
    const handlers = registerAll({});

    const result = await handlers.get('agent_approval_decide')!({
      cardId: 'card-1',
      decision: 'approve',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('already expired');
  });

  it('points an ordinary card at the tool that handles it', async () => {
    approvalsMock.decideApproval.mockResolvedValue({ outcome: 'not-approval' });
    const handlers = registerAll({});

    const result = await handlers.get('agent_approval_decide')!({
      cardId: 'card-9',
      decision: 'approve',
    });

    expect(result.content[0]?.text).toContain('card_dismiss');
  });
});

describe('a waiting run says what it is waiting on', () => {
  it('annotates the waiting run in agent_runs_list', async () => {
    // "waiting" alone reads as stuck. The answer is a decision the caller
    // reading this line can make.
    stubDb();
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(AGENT));
    runsMock.listRunsForOwner.mockResolvedValue([
      {
        id: 'run-1',
        status: 'waiting',
        triggerKind: 'schedule',
        createdAt: '2026-08-28T09:00:00.000Z',
        durationMs: null,
        error: null,
        errorKind: null,
      },
    ]);
    approvalsMock.listPendingApprovals.mockResolvedValue([PENDING]);
    const handlers = registerAll({});

    const text =
      (await handlers.get('agent_runs_list')!({ agentId: 'agent-1' })).content[0]?.text ?? '';

    expect(text).toContain('- waiting · via schedule');
    expect(text).toContain('Waiting on you:');
    expect(text).toContain('cardId: card-1');
  });

  it('spends no query on approvals when nothing is waiting', async () => {
    stubDb();
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(AGENT));
    runsMock.listRunsForOwner.mockResolvedValue([
      {
        id: 'run-2',
        status: 'succeeded',
        triggerKind: 'manual',
        createdAt: '2026-08-28T09:00:00.000Z',
        durationMs: 1200,
        error: null,
        errorKind: null,
      },
    ]);
    approvalsMock.listPendingApprovals.mockClear();
    const handlers = registerAll({});

    await handlers.get('agent_runs_list')!({ agentId: 'agent-1' });

    expect(approvalsMock.listPendingApprovals).not.toHaveBeenCalled();
  });
});

describe('agent_memory_forget', () => {
  beforeEach(() => {
    stubDb();
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(AGENT));
  });

  it('lists entryIds so selective forgetting is reachable at all', async () => {
    memoryMock.readAgentMemory.mockResolvedValue({
      summary: 'Handles P1s.',
      entries: [{ id: 'mem-1', content: 'Acme uses UTC.', createdAt: new Date(0) }],
    });
    const handlers = registerAll({});
    const result = await handlers.get('agent_memory_list')!({ agentId: 'agent-1' });
    expect(result.content[0]?.text).toContain('(entryId: mem-1)');
  });

  it('refuses a call that names nothing to forget', async () => {
    const handlers = registerAll({});
    const result = await handlers.get('agent_memory_forget')!({ agentId: 'agent-1' });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Nothing to forget');
    expect(memoryMock.forgetAgentMemory).not.toHaveBeenCalled();
  });

  it('forgets named entries immediately and names the ids that matched nothing', async () => {
    memoryMock.forgetAgentMemory.mockResolvedValue({
      entriesDeleted: 1,
      summaryCleared: false,
      missingIds: ['mem-9'],
    });
    const handlers = registerAll({});
    const result = await handlers.get('agent_memory_forget')!({
      agentId: 'agent-1',
      entryIds: ['mem-1', 'mem-9'],
    });
    expect(result.isError).toBeUndefined();
    expect(memoryMock.forgetAgentMemory).toHaveBeenCalledWith('agent-1', {
      kind: 'entries',
      entryIds: ['mem-1', 'mem-9'],
    });
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('1/2');
    expect(text).toContain('mem-9: no entry of this bot has that id.');
  });

  it('every named id missing is an error result', async () => {
    memoryMock.forgetAgentMemory.mockResolvedValue({
      entriesDeleted: 0,
      summaryCleared: false,
      missingIds: ['mem-9'],
    });
    const handlers = registerAll({});
    const result = await handlers.get('agent_memory_forget')!({
      agentId: 'agent-1',
      entryIds: ['mem-9'],
    });
    expect(result.isError).toBe(true);
  });

  it('all without confirm is a dry run that deletes nothing', async () => {
    memoryMock.countAgentMemory.mockResolvedValue({ entries: 12, hasSummary: true });
    const handlers = registerAll({});
    const result = await handlers.get('agent_memory_forget')!({ agentId: 'agent-1', all: true });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain('12 entries and the rolling summary');
    expect(result.content[0]?.text).toContain('confirm: true');
    expect(memoryMock.forgetAgentMemory).not.toHaveBeenCalled();
  });

  it('all with confirm clears everything', async () => {
    memoryMock.countAgentMemory.mockResolvedValue({ entries: 12, hasSummary: true });
    memoryMock.forgetAgentMemory.mockResolvedValue({
      entriesDeleted: 12,
      summaryCleared: true,
      missingIds: [],
    });
    const handlers = registerAll({});
    const result = await handlers.get('agent_memory_forget')!({
      agentId: 'agent-1',
      all: true,
      confirm: true,
    });
    expect(result.isError).toBeUndefined();
    expect(memoryMock.forgetAgentMemory).toHaveBeenCalledWith('agent-1', {
      kind: 'all',
    });
    expect(result.content[0]?.text).toContain('12 entries and the rolling summary forgotten');
  });

  it('refuses all mixed with a narrower selector', async () => {
    const handlers = registerAll({});
    const result = await handlers.get('agent_memory_forget')!({
      agentId: 'agent-1',
      all: true,
      entryIds: ['mem-1'],
      confirm: true,
    });
    expect(result.isError).toBe(true);
    expect(memoryMock.forgetAgentMemory).not.toHaveBeenCalled();
  });

  it('lets a run forget named entries but never wipe the whole record', async () => {
    memoryMock.forgetAgentMemory.mockResolvedValue({
      entriesDeleted: 1,
      summaryCleared: false,
      missingIds: [],
    });
    const handlers = registerAll({ agent: { agentId: 'agent-1' } });

    const wipe = await handlers.get('agent_memory_forget')!({
      agentId: 'agent-1',
      all: true,
      confirm: true,
    });
    expect(wipe.isError).toBe(true);
    expect(wipe.content[0]?.text).toContain('whole memory');
    expect(memoryMock.forgetAgentMemory).not.toHaveBeenCalled();

    const selective = await handlers.get('agent_memory_forget')!({
      agentId: 'agent-1',
      entryIds: ['mem-1'],
    });
    expect(selective.isError).toBeUndefined();
    expect(memoryMock.forgetAgentMemory).toHaveBeenCalledTimes(1);
  });

  it('clears the rolling summary on its own', async () => {
    memoryMock.forgetAgentMemory.mockResolvedValue({
      entriesDeleted: 0,
      summaryCleared: true,
      missingIds: [],
    });
    const handlers = registerAll({});
    const result = await handlers.get('agent_memory_forget')!({
      agentId: 'agent-1',
      summary: true,
    });
    expect(result.isError).toBeUndefined();
    expect(memoryMock.forgetAgentMemory).toHaveBeenCalledWith('agent-1', {
      kind: 'summary',
    });
    expect(result.content[0]?.text).toContain('Rolling summary cleared.');
  });
});

describe('agent_run_now', () => {
  /** An agent with an armed schedule. */
  const RUNNABLE = {
    ...AGENT,
    triggers: [
      {
        id: 'trigger-1',
        draft: { kind: 'schedule', recurrences: [], timezone: 'America/Chicago' },
        enabled: true,
        lastFiredAt: null,
        lastError: null,
        nextRunAt: '2026-08-30T13:00:00.000Z',
        keyHint: null,
      },
    ],
  };

  beforeEach(() => {
    runNowMock.createAgentRun.mockResolvedValue({ ok: true, val: { runId: 'run-7' } });
    runNowMock.findInProgressRun.mockResolvedValue(null);
  });

  it('starts an enabled bot whose schedule is on, and leaves the schedule alone', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(RUNNABLE));
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_now')!({ agentId: 'agent-1' });

    expect(result.isError).toBeUndefined();
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('runId: run-7');
    expect(text).toContain('next scheduled run is still 2026-08-30T13:00:00.000Z');
    // Recorded as the manual run it is, with the state a scheduled run gets
    // so trigger.scheduledFor binds the same way.
    expect(runNowMock.createAgentRun).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        agentId: 'agent-1',
        triggerId: null,
        triggerKind: 'manual',
        triggeredBySubject: 'auth0|alice',
        definition: { instructions: AGENT.instructions, tools: AGENT.tools },
        initialState: expect.objectContaining({ timezone: 'America/Chicago' }),
      }),
      // Each started run is noted in the logs (debug), as the owner's.
      { log: expect.any(Function) }
    );
  });

  it('says the bot is off rather than running it', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(
      ownerAccess({ ...RUNNABLE, enabled: false })
    );
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_now')!({ agentId: 'agent-1' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('is turned off');
    expect(runNowMock.createAgentRun).not.toHaveBeenCalled();
  });

  it('says the bot is not schedule-triggered, and what does trigger it', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(
      ownerAccess({
        ...RUNNABLE,
        triggers: [
          {
            id: 'trigger-2',
            draft: { kind: 'event', eventId: 'microsoft/mail.received' },
            enabled: true,
            lastFiredAt: null,
            lastError: null,
            nextRunAt: null,
            keyHint: null,
          },
        ],
      })
    );
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_now')!({ agentId: 'agent-1' });

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('is not triggered by a schedule');
    expect(text).toContain('It runs: on demand');
    expect(runNowMock.createAgentRun).not.toHaveBeenCalled();
  });

  it('separates a switched-off schedule from having none', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(
      ownerAccess({
        ...RUNNABLE,
        triggers: [{ ...RUNNABLE.triggers[0], enabled: false }],
      })
    );
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_now')!({ agentId: 'agent-1' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('that trigger is switched off');
    expect(runNowMock.createAgentRun).not.toHaveBeenCalled();
  });

  it('refuses agent-run callers — chaining carries the guards, this does not', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(RUNNABLE));
    const handlers = registerAll({ agent: { agentId: 'agent-9' } });

    const result = await handlers.get('agent_run_now')!({ agentId: 'agent-1' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('chain them instead');
    expect(runNowMock.createAgentRun).not.toHaveBeenCalled();
  });

  it("reports the cap's own message when the run is refused", async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(RUNNABLE));
    runNowMock.createAgentRun.mockResolvedValue({
      ok: false,
      err: {
        type: 'DAILY_RUN_CAP',
        message: 'This organization has reached its 200 runs per day.',
      },
    });
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_now')!({ agentId: 'agent-1' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('200 runs per day');
  });

  it('refuses when a run is already queued or running, and says so', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(RUNNABLE));
    runNowMock.findInProgressRun.mockResolvedValue({ id: 'run-3', status: 'running' });
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_now')!({ agentId: 'agent-1' });

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('already has a run running');
    expect(text).toContain('run-3');
    expect(text).toContain('confirm: true');
    expect(runNowMock.createAgentRun).not.toHaveBeenCalled();
  });

  it('starts anyway once confirm: true is given, without asking again', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(RUNNABLE));
    runNowMock.findInProgressRun.mockResolvedValue({ id: 'run-3', status: 'running' });
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_now')!({ agentId: 'agent-1', confirm: true });

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain('runId: run-7');
    expect(runNowMock.createAgentRun).toHaveBeenCalledTimes(1);
  });

  describe('a bot with an API trigger', () => {
    /** An agent whose API trigger declares two inputs, and has no schedule. */
    const API_AGENT = {
      ...AGENT,
      triggers: [
        {
          id: 'trigger-api',
          draft: {
            kind: 'api',
            inputs: [
              { name: 'ticket', label: 'Ticket number' },
              { name: 'note', label: 'Note to add' },
            ],
          },
          enabled: true,
          lastFiredAt: null,
          lastError: null,
          nextRunAt: null,
          keyHint: 'abcd',
        },
      ],
    };

    it('starts it as a manual run carrying the inputs, without a schedule', async () => {
      accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(API_AGENT));
      const handlers = registerAll({});

      const result = await handlers.get('agent_run_now')!({
        agentId: 'agent-1',
        inputs: { ticket: 'INC-4411', note: 'Customer confirmed the fix' },
      });

      expect(result.isError).toBeUndefined();
      expect(result.content[0]?.text).toContain('runId: run-7');
      expect(runNowMock.createAgentRun).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          agentId: 'agent-1',
          triggerId: null,
          triggerKind: 'manual',
          triggeredBySubject: 'auth0|alice',
          initialState: { ticket: 'INC-4411', note: 'Customer confirmed the fix' },
        }),
        { log: expect.any(Function) }
      );
    });

    it('names the inputs it is still missing, with their labels', async () => {
      accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(API_AGENT));
      const handlers = registerAll({});

      const result = await handlers.get('agent_run_now')!({
        agentId: 'agent-1',
        inputs: { ticket: 'INC-4411' },
      });

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Missing input: note (Note to add)');
      expect(runNowMock.createAgentRun).not.toHaveBeenCalled();
    });

    it('refuses an input the trigger does not declare, and lists the ones it does', async () => {
      accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(API_AGENT));
      const handlers = registerAll({});

      const result = await handlers.get('agent_run_now')!({
        agentId: 'agent-1',
        inputs: { ticket: 'INC-4411', note: 'ok', priority: 'high' },
      });

      expect(result.isError).toBe(true);
      const text = result.content[0]?.text ?? '';
      expect(text).toContain('Unknown input: priority');
      expect(text).toContain('This bot takes ticket, note.');
      expect(runNowMock.createAgentRun).not.toHaveBeenCalled();
    });

    it('refuses inputs that are not text, before anything is checked', async () => {
      accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(API_AGENT));
      const handlers = registerAll({});

      const result = await handlers.get('agent_run_now')!({
        agentId: 'agent-1',
        inputs: { ticket: 42 },
      });

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('object of text values');
      expect(runNowMock.createAgentRun).not.toHaveBeenCalled();
    });

    it('refuses a bot with no API trigger when it is handed inputs', async () => {
      accessGrantsMock.resolveAgentAccess.mockResolvedValue(ownerAccess(RUNNABLE));
      const handlers = registerAll({});

      const result = await handlers.get('agent_run_now')!({
        agentId: 'agent-1',
        inputs: { ticket: 'INC-4411' },
      });

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('has no API trigger, so it takes no inputs');
      expect(runNowMock.createAgentRun).not.toHaveBeenCalled();
    });

    it('does not start an API trigger that is switched off', async () => {
      accessGrantsMock.resolveAgentAccess.mockResolvedValue(
        ownerAccess({
          ...API_AGENT,
          triggers: [{ ...API_AGENT.triggers[0], enabled: false }],
        })
      );
      const handlers = registerAll({});

      const result = await handlers.get('agent_run_now')!({
        agentId: 'agent-1',
        inputs: { ticket: 'INC-4411', note: 'ok' },
      });

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('API trigger is switched off');
      expect(runNowMock.createAgentRun).not.toHaveBeenCalled();
    });
  });
});

describe('sharing — a grantee reaches a bot someone else shared with them', () => {
  /** The AgentAccess shape resolveAgentAccess returns for a grantee. */
  const granteeAccess = (agent: unknown) => ({
    agent,
    ownerSubject: 'auth0|owner',
    viewerIsOwner: false,
    grant: { id: 'grant-1', expiresAt: null },
  });

  it('agent_list lists bots shared with the caller, separately from their own', async () => {
    storeMock.listAgents.mockResolvedValue([AGENT]);
    accessGrantsMock.listAgentsManagedBy.mockResolvedValue([
      {
        agent: { ...AGENT, id: 'agent-2', name: 'Renewals' },
        ownerSubject: 'auth0|owner',
        ownerName: 'Owner Person',
        ownerEmail: 'owner@example.com',
        expiresAt: null,
      },
    ]);
    const handlers = registerAll({});

    const text = (await handlers.get('agent_list')!({})).content[0]?.text ?? '';

    expect(text).toContain('1 bot(s) of yours:');
    expect(text).toContain('Triage');
    expect(text).toContain('1 bot(s) shared with you:');
    expect(text).toContain('Renewals');
    expect(text).toContain('shared by Owner Person');
  });

  it('agent_get reads a shared bot exactly as the owner would', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(granteeAccess(AGENT));
    const handlers = registerAll({});

    const result = await handlers.get('agent_get')!({ agentId: 'agent-1' });

    expect(result.isError).toBeUndefined();
    const parsed = JSON.parse(result.content[0]?.text ?? '');
    expect(parsed.agentId).toBe('agent-1');
  });

  it('agent_runs_list and agent_memory_list read the OWNER-scoped data for a shared bot', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(granteeAccess(AGENT));
    runsMock.listRunsForOwner.mockResolvedValue([]);
    const handlers = registerAll({});

    await handlers.get('agent_runs_list')!({ agentId: 'agent-1' });

    expect(runsMock.listRunsForOwner).toHaveBeenCalledWith(
      'auth0|owner',
      'agent-1',
      expect.anything()
    );
  });

  it('agent_patch saves through the grant, carrying the owner subject', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(granteeAccess(AGENT));
    saveMock.saveAgent.mockResolvedValue({
      outcome: 'saved',
      agentId: 'agent-1',
      apiKeys: [],
      normalized: { ...NORMALIZED, name: 'Triage', enabled: true },
    });
    const handlers = registerAll({});

    await handlers.get('agent_patch')!({
      agentId: 'agent-1',
      name: 'Triage 2',
      confirm: true,
    });

    expect(saveMock.saveAgent).toHaveBeenCalledWith(
      // The actor in the audit trail is still the caller, not the owner.
      'auth0|alice',
      expect.anything(),
      expect.objectContaining({ agentId: 'agent-1', ownerSubject: 'auth0|owner' })
    );
  });

  it("agent_run_get hides the approval card — deciding it stays the owner's call", async () => {
    stubDb({ row: { agent_id: 'agent-1' } });
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(granteeAccess(AGENT));
    runsMock.getRunForOwner.mockResolvedValue({ id: 'run-1', status: 'waiting', attempts: [] });
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_get')!({
      runId: '22222222-2222-4222-8222-222222222222',
    });

    expect(result.isError).toBeUndefined();
    expect(approvalsMock.listPendingApprovals).not.toHaveBeenCalled();
    expect(result.content[0]?.text ?? '').not.toContain('Waiting on you');
  });

  it('agent_run_resume resumes a failed run through the grant, carrying the guidance', async () => {
    stubDb({ row: { agent_id: 'agent-1', trigger_kind: 'manual' } });
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(granteeAccess(AGENT));
    const runs = jest.requireMock<{ findInProgressRun: jest.Mock; resumeAgentRun: jest.Mock }>(
      '@renkei/agents/runs'
    );
    runs.findInProgressRun.mockResolvedValue(null);
    runs.resumeAgentRun.mockResolvedValue({
      ok: true,
      val: { runId: 'run-1' },
    });
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_resume')!({
      runId: '22222222-2222-4222-8222-222222222222',
      guidance: 'File it as a Project, not a Task.',
    });

    expect(result.isError).toBeUndefined();
    expect(runs.resumeAgentRun).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        agentId: 'agent-1',
        ownerSubject: 'auth0|owner',
        resumedBySubject: 'auth0|alice',
        guidance: 'File it as a Project, not a Task.',
      })
    );
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('where it stopped, with a fresh budget');
    expect(text).toContain('Your guidance is the first thing the bot reads');
  });

  it('agent_run_resume refuses a run that is not failed, in the library’s words', async () => {
    stubDb({ row: { agent_id: 'agent-1', trigger_kind: 'event' } });
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(granteeAccess(AGENT));
    const runs = jest.requireMock<{ resumeAgentRun: jest.Mock }>('@renkei/agents/runs');
    runs.resumeAgentRun.mockResolvedValue({
      ok: false,
      err: {
        type: 'NOT_FAILED',
        message: 'This run is succeeded — only a failed run can be resumed.',
      },
    });
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_resume')!({
      runId: '22222222-2222-4222-8222-222222222222',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text ?? '').toContain('only a failed run can be resumed');
  });

  it('agent_run_cancel resolves the bot from the run and cancels through the grant', async () => {
    stubDb({ row: { agent_id: 'agent-1' } });
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(granteeAccess(AGENT));
    cancelMock.requestRunCancellation.mockResolvedValue({ outcome: 'canceling' });
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_cancel')!({
      runId: '22222222-2222-4222-8222-222222222222',
    });

    expect(result.isError).toBeUndefined();
    expect(cancelMock.requestRunCancellation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        agentId: 'agent-1',
        ownerSubject: 'auth0|owner',
        canceledBySubject: 'auth0|alice',
      })
    );
  });
});

describe('halting stuck runs from chat', () => {
  const RUN = '33333333-3333-4333-8333-333333333333';
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

  it('a cancel on a stuck run says it will likely never land, and points at agent_run_halt', async () => {
    stubDb({ row: { agent_id: 'agent-1' } });
    cancelMock.requestRunCancellation.mockResolvedValue({ outcome: 'canceling' });
    haltMock.findHaltCandidate.mockResolvedValue({
      id: RUN,
      status: 'queued',
      createdAt: hoursAgo(30),
      resumedAt: null,
    });
    const handlers = registerAll({});

    const text = (await handlers.get('agent_run_cancel')!({ runId: RUN })).content[0]?.text ?? '';

    expect(text).toContain('stuck');
    expect(text).toContain('agent_run_halt');
  });

  it('a cancel on a fresh run reads as before', async () => {
    stubDb({ row: { agent_id: 'agent-1' } });
    cancelMock.requestRunCancellation.mockResolvedValue({ outcome: 'canceling' });
    haltMock.findHaltCandidate.mockResolvedValue({
      id: RUN,
      status: 'queued',
      createdAt: hoursAgo(0.5),
      resumedAt: null,
    });
    const handlers = registerAll({});

    const text = (await handlers.get('agent_run_cancel')!({ runId: RUN })).content[0]?.text ?? '';

    expect(text).toMatch(/^Cancellation requested\. agent_run_get/);
  });

  it('halts one run: the bot comes from the run, the run stays the owner’s', async () => {
    stubDb({ row: { agent_id: 'agent-1' } });
    haltMock.haltStuckRuns.mockResolvedValue({ outcome: 'halted', runIds: [RUN] });
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_halt')!({ runId: RUN });

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toMatch(/^Halted\./);
    expect(haltMock.haltStuckRuns).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'agent-1',
        runId: RUN,
        ownerSubject: 'auth0|alice',
        bySubject: 'auth0|alice',
      })
    );
  });

  it('halts every stuck run of a bot, and says how many', async () => {
    haltMock.haltStuckRuns.mockResolvedValue({ outcome: 'halted', runIds: ['r1', 'r2', 'r3'] });
    const handlers = registerAll({});

    const text =
      (await handlers.get('agent_run_halt')!({ agentId: 'agent-1' })).content[0]?.text ?? '';

    expect(text).toContain('Halted 3 stuck runs of “Triage”');
    expect(haltMock.haltStuckRuns).toHaveBeenCalledWith(
      expect.not.objectContaining({ runId: expect.anything() })
    );
  });

  it('says so when there is nothing stuck to halt', async () => {
    haltMock.haltStuckRuns.mockResolvedValue({ outcome: 'halted', runIds: [] });
    const handlers = registerAll({});

    const text =
      (await handlers.get('agent_run_halt')!({ agentId: 'agent-1' })).content[0]?.text ?? '';

    expect(text).toContain('has no stuck runs to halt');
  });

  it('refuses a run that is not stuck yet, and names cancel', async () => {
    stubDb({ row: { agent_id: 'agent-1' } });
    haltMock.haltStuckRuns.mockResolvedValue({ outcome: 'not-stuck', status: 'running' });
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_halt')!({ runId: RUN });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('agent_run_cancel');
  });

  it('takes exactly one of runId or agentId', async () => {
    const handlers = registerAll({});
    expect((await handlers.get('agent_run_halt')!({})).isError).toBe(true);
    expect(
      (await handlers.get('agent_run_halt')!({ runId: RUN, agentId: 'agent-1' })).isError
    ).toBe(true);
    expect(haltMock.haltStuckRuns).not.toHaveBeenCalled();
  });

  it('refuses agent-run callers, as cancel does', async () => {
    const handlers = registerAll({ agent: { agentId: 'agent-9' } });
    const result = await handlers.get('agent_run_halt')!({ agentId: 'agent-1' });
    expect(result.isError).toBe(true);
    expect(haltMock.haltStuckRuns).not.toHaveBeenCalled();
  });

  it('cannot reach a run the caller has no access to', async () => {
    stubDb({ row: { agent_id: 'agent-x' } });
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(null);
    const handlers = registerAll({});
    const result = await handlers.get('agent_run_halt')!({ runId: RUN });
    expect(result.isError).toBe(true);
    expect(haltMock.haltStuckRuns).not.toHaveBeenCalled();
  });
});

describe("token usage — the dashboards' numbers, over MCP", () => {
  const buckets = (value: number) => ({
    today: value,
    yesterday: 0,
    week: value,
    month: value,
    quarter: value,
    year: value,
    allTime: value,
  });
  const usage = (input: number, output: number, cached = 0) => ({
    input: buckets(input),
    output: buckets(output),
    cacheRead: buckets(cached),
    cacheWrite: buckets(0),
  });

  it('agent_runs_list carries a tokens line per run, and none for a run the ledger has nothing on', async () => {
    runsMock.listRunsForOwner.mockResolvedValue([
      {
        id: 'run-1',
        status: 'succeeded',
        triggerKind: 'manual',
        createdAt: '2026-01-02T00:00:00Z',
        durationMs: 4000,
        error: null,
        errorKind: null,
      },
      {
        id: 'run-2',
        status: 'queued',
        triggerKind: 'schedule',
        createdAt: '2026-01-03T00:00:00Z',
        durationMs: null,
        error: null,
        errorKind: null,
      },
    ]);
    usageMock.getTokenUsageByRun.mockResolvedValue({
      'run-1': { input: 12_400, output: 900, cacheRead: 3_100, cacheWrite: 0, calls: 3 },
    });
    const handlers = registerAll({});

    const result = await handlers.get('agent_runs_list')!({ agentId: 'agent-1' });

    const text = result.content[0]?.text ?? '';
    expect(usageMock.getTokenUsageByRun).toHaveBeenCalledWith(['run-1', 'run-2']);
    expect(text).toContain(
      '  runId: run-1\n  tokens: 12,400 in (3,100 cached) · 900 out · 3 model calls'
    );
    expect(text.split('tokens:')).toHaveLength(2);
  });

  it("agent_run_get appends the run's tokens in total and by model", async () => {
    stubDb({ row: { agent_id: 'agent-1' } });
    runsMock.getRunForOwner.mockResolvedValue({
      id: 'run-1',
      status: 'succeeded',
      attempts: [],
      batches: [],
      definition: { instructions: AGENT.instructions, tools: AGENT.tools },
    });
    usageMock.getRunTokenUsage.mockResolvedValue([
      {
        provider: 'anthropic',
        model: 'claude-big',
        input: 1_000,
        output: 50,
        cacheRead: 400,
        cacheWrite: 20,
        calls: 2,
      },
    ]);
    const handlers = registerAll({});

    const result = await handlers.get('agent_run_get')!({
      runId: '22222222-2222-4222-8222-222222222222',
    });

    const text = result.content[0]?.text ?? '';
    expect(text.startsWith('DEBUG MD')).toBe(true);
    expect(text).toContain('## Token usage');
    expect(text).toContain(
      '- Total: 1,000 in (400 cached) · 50 out · 20 cache writes · 2 model calls'
    );
    expect(text).not.toContain('By step');
    expect(text).toContain('- claude-big: 1,000 in (400 cached) · 50 out · 20 cache writes');
  });

  it('agent_usage_get with an agentId reads through the access resolver and renders the panel', async () => {
    usageMock.getAgentTokenUsage.mockResolvedValue(usage(5_000, 400, 1_000));
    usageMock.getTokenUsageByModel.mockResolvedValue([
      { provider: 'anthropic', model: 'claude-big', ...usage(5_000, 400, 1_000) },
    ]);
    usageMock.getAgentToolUsage.mockResolvedValue([
      {
        tool: 'jira_search_issues',
        connector: 'jira',
        calls: 12,
        errors: 1,
        medianMs: 300,
        p95Ms: 1200,
      },
    ]);
    const handlers = registerAll({});

    const result = await handlers.get('agent_usage_get')!({ agentId: 'agent-1', period: 'week' });

    expect(result.isError).toBeUndefined();
    expect(accessGrantsMock.resolveAgentAccess).toHaveBeenCalledWith('auth0|alice', 'agent-1');
    expect(usageMock.getAgentToolUsage).toHaveBeenCalledWith('agent-1', 30, expect.any(Date));
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('Usage of "Triage" (agentId: agent-1)');
    expect(text).toContain('- This week: 5,000 in (1,000 cached) · 400 out');
    expect(text).toContain('- Yesterday: 0 in · 0 out');
    expect(text).toContain(
      'By model · this week:\n- claude-big: 5,000 in (1,000 cached) · 400 out'
    );
    expect(text).not.toContain('By step');
    expect(text).toContain('Tool calls, last 30 days: 12 (1 failed)');
    expect(text).toContain('- jira_search_issues: 12 calls · 1 failed · median 300ms, p95 1.2s');
  });

  it('agent_usage_get defaults to this month', async () => {
    const handlers = registerAll({});
    const result = await handlers.get('agent_usage_get')!({ agentId: 'agent-1' });
    expect(result.content[0]?.text ?? '').toContain('By model · this month:');
  });

  it('agent_usage_get reads an unreachable agentId as not-found', async () => {
    accessGrantsMock.resolveAgentAccess.mockResolvedValue(null);
    const handlers = registerAll({});
    const result = await handlers.get('agent_usage_get')!({ agentId: 'agent-9' });
    expect(result.isError).toBe(true);
    expect(usageMock.getAgentTokenUsage).not.toHaveBeenCalled();
  });

  it('agent_usage_get without an agentId lists every reachable bot, largest spend first', async () => {
    storeMock.listAgents.mockResolvedValue([
      { ...AGENT, id: 'agent-1', name: 'Triage' },
      { ...AGENT, id: 'agent-2', name: 'Digest' },
    ]);
    accessGrantsMock.listAgentsManagedBy.mockResolvedValue([
      {
        agent: { ...AGENT, id: 'agent-3', name: 'Theirs' },
        ownerSubject: 'auth0|owner',
        ownerName: 'Owner',
        ownerEmail: 'owner@example.com',
      },
    ]);
    usageMock.getTokenUsageByAgent.mockResolvedValue({
      'agent-1': usage(100, 10),
      'agent-3': usage(900, 90, 300),
      // An agent the caller cannot reach never appears, whatever it spent.
      'agent-4': usage(1_000_000, 1),
    });
    const handlers = registerAll({});

    const result = await handlers.get('agent_usage_get')!({});

    const text = result.content[0]?.text ?? '';
    expect(text).toContain('Token usage of 3 bot(s) · this month: 1,000 in (300 cached) · 100 out');
    expect(text.indexOf('Theirs (shared by Owner)')).toBeLessThan(text.indexOf('- Triage:'));
    expect(text.indexOf('- Triage:')).toBeLessThan(text.indexOf('- Digest:'));
    expect(text).toContain('- Digest: 0 in · 0 out\n  agentId: agent-2');
    expect(text).not.toContain('agent-4');
    expect(accessGrantsMock.resolveAgentAccess).not.toHaveBeenCalled();
  });

  it('agent_usage_get stays open to agent-run callers — it is a read', async () => {
    const handlers = registerAll({ agent: { agentId: 'agent-9' } });
    const result = await handlers.get('agent_usage_get')!({ agentId: 'agent-1' });
    expect(result.isError).toBeUndefined();
  });
});
