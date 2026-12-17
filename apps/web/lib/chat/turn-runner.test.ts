/* eslint-disable @typescript-eslint/consistent-type-assertions -- a null db for fakes that never touch it */
/**
 * The loop's promises, against fakes: a plain reply completes the turn;
 * tool calls are run, fed back as a tool_results row, and answered by a
 * fresh assistant row; a cancel between chunks or between calls ends the
 * turn as canceled; the wall clock and the iteration cap end it as
 * interrupted / failed; a model error is reported in the person's words;
 * and every event the channel saw reassembles into the stored rows.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type {
  LlmContentBlock,
  LlmMessage,
  LlmProvider,
  LlmResponse,
  ResolvedLlm,
} from '@renkei/agent-llm';
import type { McpClient } from '@renkei/mcp-client';
import { createLocalToolSet, END_TURN_META, textResult, type LocalTool } from './local-tools';
import { openTurnChannel, resetTurnChannels, type TurnChannel } from './turn-events';
import {
  attachmentBlocksOfMeta,
  DEFAULT_TURN_LIMITS,
  runChatTurn,
  toolGroups,
  type TurnInput,
  type TurnOutcome,
  type TurnPermissions,
  type TurnStore,
} from './turn-runner';
import { OUT_OF_TIME_ERROR } from './turn-runner.model';
import { applyStreamEvent, initialThreadState, type ThreadState } from './stream-events';
import type { ChatStreamEvent } from './stream-events';
import type { LocalToolContext } from './local-tools';
import { resourceCipher } from './content-crypto';
import type { ToolPermissionDecision } from './views';
import { decideTool, emptyLayers } from './tool-decision';

/**
 * A turn's permissions from a sketch of the layers (tool-decision.ts):
 * the person's always-allowed tools, blocked ones, the organization's
 * locks, and Auto mode's high-risk tools when it is on.
 */
function permit(sketch: {
  allow?: string[];
  deny?: string[];
  locked?: string[];
  autoHighRisk?: string[];
  /** This chat's Ask: a read tool made to ask. */
  ask?: string[];
}): TurnPermissions {
  const locked = new Set(sketch.locked ?? []);
  const base = emptyLayers();
  const layers = {
    ...base,
    session: { ...base.session, ask: new Set(sketch.ask ?? []) },
    locked,
    user: { allow: new Set(sketch.allow ?? []), deny: new Set(sketch.deny ?? []) },
    auto: sketch.autoHighRisk
      ? { highRisk: (name: string) => (sketch.autoHighRisk ?? []).includes(name) }
      : null,
  };
  return { decide: (name, kind) => decideTool(layers, name, kind), locked };
}

/** A chat key for the fixtures: the ciphers under test only care that one is there. */
const testCipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});

interface Row {
  id: string;
  seq: number;
  role: string;
  kind: string;
  status: string;
  blocks: LlmContentBlock[];
  error: string | null;
}

function fakeStore() {
  const rows = new Map<string, Row>();
  let seq = 1;
  let outcome: TurnOutcome | null = null;
  let cancelOnHeartbeat = false;
  const usage: number[] = [];
  const artifacts: { messageId: string; filename: string }[] = [];
  const stages: (string | null)[] = [];
  // The permission column: the ask the runner wrote, and the answer a
  // "route" (the test) writes into it for the poll to find.
  const asks: { toolUseId: string; name: string; messageId: string; locked?: boolean }[] = [];
  let pending: { toolUseId: string; decision: ToolPermissionDecision | null } | null = null;
  let cleared = 0;
  const suspensions: number[] = [];
  const store: TurnStore = {
    async suspendTurn(iterations) {
      suspensions.push(iterations);
    },
    async appendMessage(input) {
      seq += 1;
      const id = `m${seq}`;
      rows.set(id, {
        id,
        seq,
        role: input.role,
        kind: input.kind,
        status: input.status,
        blocks: input.blocks,
        error: null,
      });
      return { id, seq, createdAt: new Date(0) };
    },
    async flushAssistant(id, blocks, patch) {
      const row = rows.get(id) ?? {
        id,
        seq: 1,
        role: 'assistant',
        kind: 'assistant',
        status: 'streaming',
        blocks: [],
        error: null,
      };
      rows.set(id, {
        ...row,
        blocks,
        status: patch.status ?? row.status,
        error: patch.error === undefined ? row.error : patch.error,
      });
    },
    async heartbeat(_iterations, stage) {
      stages.push(stage);
      return cancelOnHeartbeat;
    },
    async finishTurn(result) {
      outcome = result;
    },
    async recordUsage(u) {
      usage.push(u.outputTokens);
    },
    async requestToolPermission(ask) {
      asks.push({
        toolUseId: ask.toolUseId,
        name: ask.name,
        messageId: ask.messageId,
        ...(ask.locked ? { locked: true } : {}),
      });
      pending = { toolUseId: ask.toolUseId, decision: null };
    },
    async readToolPermission(toolUseId) {
      return pending && pending.toolUseId === toolUseId ? pending.decision : null;
    },
    async clearToolPermission() {
      cleared += 1;
      pending = null;
    },
    async storeArtifacts(messageId, files) {
      artifacts.push(...files.map((file) => ({ messageId, filename: file.filename })));
      return files.map((file, index) => ({
        id: `artifact-${artifacts.length}-${index}`,
        filename: file.filename,
        contentType: file.mediaType,
        sizeBytes: file.dataBase64.length,
        extractStatus: 'none',
      }));
    },
  };
  return {
    store,
    rows,
    usage,
    artifacts,
    stages,
    asks,
    suspensions,
    pending: () => pending,
    cleared: () => cleared,
    /** What the decision route does to the row, minus the channel. */
    decideOnRow(decision: 'once' | 'always' | 'deny') {
      if (pending) pending = { ...pending, decision };
    },
    outcome: () => outcome,
    setCancelOnHeartbeat(value: boolean) {
      cancelOnHeartbeat = value;
    },
  };
}

function provider(replies: LlmResponse[]): LlmProvider {
  let index = 0;
  return {
    async complete() {
      const reply = replies[Math.min(index, replies.length - 1)];
      index += 1;
      return ok(reply);
    },
  };
}

function llmOf(p: LlmProvider, extra: Partial<ResolvedLlm> = {}): ResolvedLlm {
  return {
    provider: p,
    modelConfigId: 'model-1',
    providerName: 'anthropic',
    model: 'claude-x',
    maxOutputTokens: 4096,
    ...extra,
  };
}

const text = (t: string): LlmResponse => ({
  content: [{ type: 'text', text: t }],
  stopReason: 'end_turn',
  usage: { inputTokens: 10, outputTokens: 5 },
});

const toolCall = (name: string, input: unknown): LlmResponse => ({
  content: [
    { type: 'thinking', thinking: 'let me check', signature: 'sig' },
    { type: 'tool_use', id: `tu_${name}`, name, input },
  ],
  stopReason: 'tool_use',
  usage: { inputTokens: 20, outputTokens: 8 },
});

/** A reply that said nothing: just a thought, no text and no tool call. */
const silentThinking = (
  thinking: string,
  stopReason: LlmResponse['stopReason'] = 'max_tokens'
): LlmResponse => ({
  content: [{ type: 'thinking', thinking, signature: 'sig' }],
  stopReason,
  usage: { inputTokens: 20, outputTokens: 4096 },
});

function fakeMcp(calls: string[]): McpClient {
  return {
    async initialize() {},
    async listTools() {
      return [];
    },
    async callTool(name, args) {
      calls.push(`${name}:${JSON.stringify(args)}`);
      return { content: [{ type: 'text', text: `result of ${name}` }], isError: false, meta: {} };
    },
  };
}

const localContext: LocalToolContext = {
  // The fakes never touch it.
  subject: 'u',
  chatId: 'c',
  cipher: testCipher,
  spaceId: null,
  readOnly: false,
};

function inputFor(turnId: string): TurnInput {
  return {
    turnId,
    assistantMessage: { id: 'm1', seq: 1, createdAt: new Date(0) },
    system: 'be helpful',
    history: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    thinkingBudget: null,
  };
}

/** Polls until `predicate` is true, instead of racing a fixed sleep against the flush timer. */
async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitUntil: timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function watch(channel: TurnChannel): { events: ChatStreamEvent[]; state: () => ThreadState } {
  const events: ChatStreamEvent[] = [];
  let state = initialThreadState([], null);
  channel.subscribe(0, ({ event }) => {
    events.push(event);
    state = applyStreamEvent(state, event);
  });
  return { events, state: () => state };
}

beforeEach(() => {
  resetTurnChannels();
});

describe('toolGroups', () => {
  const isRead = (use: string) => use.startsWith('r');

  it('batches consecutive reads up to the width and isolates every act', () => {
    expect(toolGroups(['r1', 'r2', 'a1', 'r3', 'a2', 'a3', 'r4'], isRead, 4)).toEqual([
      ['r1', 'r2'],
      ['a1'],
      ['r3'],
      ['a2'],
      ['a3'],
      ['r4'],
    ]);
    expect(toolGroups(['r1', 'r2', 'r3', 'r4', 'r5'], isRead, 2)).toEqual([
      ['r1', 'r2'],
      ['r3', 'r4'],
      ['r5'],
    ]);
  });

  it('batches consecutive concurrent acts together, apart from the reads around them', () => {
    const isConcurrent = (use: string) => use.startsWith('d');
    expect(
      toolGroups(['r1', 'd1', 'd2', 'r2', 'a1', 'd3', 'd4', 'd5'], isRead, 2, isConcurrent)
    ).toEqual([['r1'], ['d1', 'd2'], ['r2'], ['a1'], ['d3', 'd4'], ['d5']]);
    expect(toolGroups(['d1', 'd2'], isRead, 1, isConcurrent)).toEqual([['d1'], ['d2']]);
    expect(toolGroups(['d1', 'd2'], isRead, 4)).toEqual([['d1'], ['d2']]);
  });

  it('runs everything alone at width 1 or with nothing vouched for', () => {
    expect(toolGroups(['r1', 'r2', 'a1'], isRead, 1)).toEqual([['r1'], ['r2'], ['a1']]);
    expect(toolGroups(['r1', 'r2'], () => false, 4)).toEqual([['r1'], ['r2']]);
    expect(toolGroups([], isRead, 4)).toEqual([]);
  });
});

describe('runChatTurn', () => {
  it('streams a plain reply into the assistant row and completes', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-1');
    const watched = watch(channel);
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([text('Hello there')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-1')
    );
    expect(outcome.status).toBe('completed');
    expect(outcome.outputTokens).toBe(5);
    expect(fake.rows.get('m1')?.status).toBe('complete');
    expect(fake.rows.get('m1')?.blocks).toEqual([{ type: 'text', text: 'Hello there' }]);
    expect(fake.outcome()?.status).toBe('completed');
    const state = watched.state();
    expect(state.messages).toHaveLength(1);
    expect(state.messages[0].blocks).toEqual([{ type: 'text', text: 'Hello there' }]);
    expect(state.messages[0].status).toBe('complete');
    expect(state.turn?.status).toBe('completed');
    expect(channel.closed).toBe(true);
  });

  it('records a turn whose ending could not be saved as failed, and says so on the thread', async () => {
    const fake = fakeStore();
    let finishes = 0;
    const store: TurnStore = {
      ...fake.store,
      async finishTurn(outcome) {
        finishes += 1;
        if (finishes === 1) throw new Error('the database went away');
        await fake.store.finishTurn(outcome);
      },
    };
    const channel = openTurnChannel('turn-end-fails');
    const watched = watch(channel);
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([text('Hello there')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-end-fails')
    );
    expect(outcome.status).toBe('failed');
    expect(fake.outcome()?.status).toBe('failed');
    expect(fake.rows.get('m1')?.status).toBe('failed');
    const state = watched.state();
    expect(state.messages[0].status).toBe('failed');
    expect(state.turn?.status).toBe('failed');
    expect(channel.closed).toBe(true);
  });

  it('runs tool calls, stores the results row, and answers again', async () => {
    const fake = fakeStore();
    const calls: string[] = [];
    const channel = openTurnChannel('turn-2');
    const watched = watch(channel);
    const local: LocalTool = {
      def: { name: 'local_echo', description: 'echo', inputSchema: { type: 'object' } },
      async execute(input) {
        return textResult(`echo ${String(input.value)}`);
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(
          provider([
            toolCall('jira_search', { jql: 'a' }),
            toolCall('local_echo', { value: 1 }),
            text('Done'),
          ])
        ),
        tools: [{ name: 'jira_search', description: '', inputSchema: {} }],
        mcp: fakeMcp(calls),
        localTools: createLocalToolSet([local]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
        // A clock that does not move, so every durationMs below is 0 by
        // construction rather than by a fast runner.
        now: () => 0,
      },
      inputFor('turn-2')
    );
    expect(outcome.status).toBe('completed');
    expect(outcome.iterations).toBe(3);
    expect(calls).toEqual(['jira_search:{"jql":"a"}']);
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(rows.map((row) => `${row.role}/${row.kind}/${row.status}`)).toEqual([
      'assistant/assistant/complete',
      'user/tool_results/complete',
      'assistant/assistant/complete',
      'user/tool_results/complete',
      'assistant/assistant/complete',
    ]);
    expect(rows[1].blocks).toEqual([
      // durationMs is the call's wall time by the runner's own clock — the
      // fixed clock above does not move, so it reads 0, and it is there.
      {
        type: 'tool_result',
        toolUseId: 'tu_jira_search',
        content: 'result of jira_search',
        durationMs: 0,
      },
    ]);
    expect(rows[3].blocks).toEqual([
      { type: 'tool_result', toolUseId: 'tu_local_echo', content: 'echo 1', durationMs: 0 },
    ]);
    // The thinking block is kept on the stored row (signature and all)...
    expect(rows[0].blocks[0]).toEqual({
      type: 'thinking',
      thinking: 'let me check',
      signature: 'sig',
    });
    // ...and the view reassembled from the stream matches, minus the signature.
    const state = watched.state();
    expect(state.messages).toHaveLength(5);
    expect(state.messages[0].blocks[0]).toEqual({ type: 'thinking', thinking: 'let me check' });
    expect(state.messages[0].blocks[1]).toEqual({
      type: 'tool_use',
      id: 'tu_jira_search',
      name: 'jira_search',
      input: { jql: 'a' },
    });
    expect(state.messages[4].blocks).toEqual([{ type: 'text', text: 'Done' }]);
    expect(watched.events.some((event) => event.type === 'tool_call_start')).toBe(true);
  });

  it('runs a prelude step before the model, kept and shown like a tool call', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-prelude');
    const watched = watch(channel);
    let ran = 0;
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([text('Cloned, and here is the answer')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      {
        ...inputFor('turn-prelude'),
        prelude: [
          {
            name: 'code_clone',
            input: { repository: 'acme/demo', branch: 'main' },
            async run() {
              ran += 1;
              return textResult('Cloned acme/demo @ main — 4.1 MB on the sandbox, 12s.');
            },
          },
        ],
      }
    );
    expect(outcome.status).toBe('completed');
    expect(ran).toBe(1);
    // One model call: the step is the runner's, not the model's.
    expect(outcome.iterations).toBe(1);
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(rows.map((row) => `${row.role}/${row.kind}/${row.status}`)).toEqual([
      'assistant/assistant/complete',
      'user/tool_results/complete',
      'assistant/assistant/complete',
    ]);
    expect(rows[0].blocks).toEqual([
      {
        type: 'tool_use',
        id: expect.stringMatching(/^prelude_/),
        name: 'code_clone',
        input: { repository: 'acme/demo', branch: 'main' },
      },
    ]);
    expect(rows[1].blocks[0]).toMatchObject({
      type: 'tool_result',
      content: 'Cloned acme/demo @ main — 4.1 MB on the sandbox, 12s.',
    });
    expect(rows[2].blocks).toEqual([{ type: 'text', text: 'Cloned, and here is the answer' }]);
    // The stream showed the step pending, then its result, then the reply.
    const types = watched.events.map((event) => event.type);
    expect(types.indexOf('tool_call_start')).toBeGreaterThan(-1);
    expect(types.indexOf('tool_call_start')).toBeLessThan(types.lastIndexOf('message_start'));
    const state = watched.state();
    expect(state.messages).toHaveLength(3);
    expect(state.messages[0].blocks[0]).toMatchObject({ type: 'tool_use', name: 'code_clone' });
    expect(state.pendingToolCalls).toEqual([]);
  });

  it("adds a discovery tool result's discoveredTools to the active set for later turns", async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-2d');
    const requests: string[][] = [];
    const captureProvider: LlmProvider = {
      async complete(request) {
        requests.push(request.tools.map((tool) => tool.name));
        if (requests.length === 1) return ok(toolCall('find_tools', { query: 'jira' }));
        if (requests.length === 2) return ok(toolCall('jira_search_issues', { jql: 'a' }));
        return ok(text('Done'));
      },
    };
    const discover: LocalTool = {
      def: { name: 'find_tools', description: 'find tools', inputSchema: { type: 'object' } },
      readOnly: true,
      async execute() {
        return textResult('Found 1 tool(s), now callable:\n- jira_search_issues: search', {
          discoveredTools: [
            { name: 'jira_search_issues', description: 'search', inputSchema: { type: 'object' } },
          ],
        });
      },
    };
    const calls: string[] = [];
    const outcome = await runChatTurn(
      {
        llm: llmOf(captureProvider),
        tools: [{ name: 'find_tools', description: 'find tools', inputSchema: {} }],
        mcp: fakeMcp(calls),
        localTools: createLocalToolSet([discover]),
        localContext,
        readOnlyTools: new Set(['find_tools', 'jira_search_issues']),
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-2d')
    );
    expect(outcome.status).toBe('completed');
    // Round 1 offers only find_tools; round 2, after discovery, also offers
    // jira_search_issues — never sent up front, only once find_tools surfaced it.
    expect(requests[0]).toEqual(['find_tools']);
    expect(requests[1].sort()).toEqual(['find_tools', 'jira_search_issues']);
    expect(requests[2].sort()).toEqual(['find_tools', 'jira_search_issues']);
    expect(calls).toEqual(['jira_search_issues:{"jql":"a"}']);
  });

  it('sends the same tool list on every request when the model takes deferred tools, surfacing a find by reference', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-2e');
    const seen: { tools: { name: string; deferred?: boolean }[]; messages: LlmMessage[] }[] = [];
    const captureProvider: LlmProvider = {
      async complete(request) {
        seen.push({
          tools: request.tools.map((tool) => ({ name: tool.name, deferred: tool.deferred })),
          messages: request.messages,
        });
        if (seen.length === 1) return ok(toolCall('find_tools', { query: 'jira' }));
        if (seen.length === 2) return ok(toolCall('jira_search_issues', { jql: 'a' }));
        return ok(text('Done'));
      },
    };
    const jira = {
      name: 'jira_search_issues',
      description: 'search',
      inputSchema: { type: 'object' },
    };
    const discover: LocalTool = {
      def: { name: 'find_tools', description: 'find tools', inputSchema: { type: 'object' } },
      readOnly: true,
      async execute() {
        return textResult('Found 1 tool(s), now callable:\n- jira_search_issues: search', {
          discoveredTools: [jira],
        });
      },
    };
    const calls: string[] = [];
    const outcome = await runChatTurn(
      {
        llm: llmOf(captureProvider, { deferTools: true }),
        tools: [{ name: 'find_tools', description: 'find tools', inputSchema: {} }],
        discoverableTools: [jira],
        mcp: fakeMcp(calls),
        localTools: createLocalToolSet([discover]),
        localContext,
        readOnlyTools: new Set(['find_tools', 'jira_search_issues']),
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-2e')
    );
    expect(outcome.status).toBe('completed');
    // The list is the same before and after the find: a thinking block is
    // signed against it, and a list that grew fails the check on Fable 5.2.
    expect(seen[0].tools).toEqual([
      { name: 'find_tools', deferred: undefined },
      { name: 'jira_search_issues', deferred: true },
    ]);
    expect(seen[1].tools).toEqual(seen[0].tools);
    expect(seen[2].tools).toEqual(seen[0].tools);
    // The find's result names what it made callable; that is what surfaces it.
    const results = seen[1].messages.flatMap((message) =>
      message.content.filter((block) => block.type === 'tool_result')
    );
    expect(results[0]).toMatchObject({ toolReferences: ['jira_search_issues'] });
    // And it still runs: the discovery widened what may be called.
    expect(calls).toEqual(['jira_search_issues:{"jql":"a"}']);
  });

  it('offers a discoverable tool the model called from memory on the very next request', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-2r');
    const requests: string[][] = [];
    const captureProvider: LlmProvider = {
      async complete(request) {
        requests.push(request.tools.map((tool) => tool.name));
        // Remembered from an earlier turn, its schema absent — the kind of
        // call that arrives with an array sent as JSON text.
        if (requests.length === 1) {
          return ok(toolCall('outlook_create_event', { requiredAttendees: '["a@b.c"]' }));
        }
        if (requests.length === 2) {
          return ok(toolCall('outlook_create_event', { requiredAttendees: ['a@b.c'] }));
        }
        return ok(text('Done'));
      },
    };
    const calls: string[] = [];
    const outcome = await runChatTurn(
      {
        llm: llmOf(captureProvider),
        tools: [{ name: 'find_tools', description: 'find tools', inputSchema: {} }],
        mcp: fakeMcp(calls),
        localTools: createLocalToolSet([]),
        localContext,
        discoverableTools: [
          { name: 'outlook_create_event', description: 'create', inputSchema: { type: 'object' } },
        ],
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-2r')
    );
    expect(outcome.status).toBe('completed');
    // The first call still runs (the MCP server is the judge of its
    // arguments); the retry is made with the schema in the request.
    expect(calls).toEqual([
      'outlook_create_event:{"requiredAttendees":"[\\"a@b.c\\"]"}',
      'outlook_create_event:{"requiredAttendees":["a@b.c"]}',
    ]);
    expect(requests[0]).toEqual(['find_tools']);
    expect(requests[1].sort()).toEqual(['find_tools', 'outlook_create_event']);
  });

  it('runs read-only calls of a round together, acts alone, and keeps the order', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-2c');
    // Each call records when it started and finished against a shared
    // counter, so overlap is observable without timers.
    let clock = 0;
    const spans = new Map<string, { started: number; finished: number }>();
    const gates = new Map<string, () => void>();
    const mcp: McpClient = {
      async initialize() {},
      async listTools() {
        return [];
      },
      async callTool(name) {
        spans.set(name, { started: clock++, finished: -1 });
        await new Promise<void>((resolve) => gates.set(name, resolve));
        spans.get(name)!.finished = clock++;
        return { content: [{ type: 'text', text: `result of ${name}` }], isError: false, meta: {} };
      },
    };
    const reply: LlmResponse = {
      content: [
        { type: 'tool_use', id: 'tu_a', name: 'search_knowledge', input: { query: 'a' } },
        { type: 'tool_use', id: 'tu_b', name: 'jira_search_issues', input: { jql: 'b' } },
        { type: 'tool_use', id: 'tu_c', name: 'jira_create_issue', input: {} },
        { type: 'tool_use', id: 'tu_d', name: 'confluence_get_page', input: { id: 'd' } },
      ],
      stopReason: 'tool_use',
      usage: { inputTokens: 20, outputTokens: 8 },
    };
    const run = runChatTurn(
      {
        llm: llmOf(provider([reply, text('Done')])),
        tools: [],
        mcp,
        localTools: createLocalToolSet([]),
        localContext,
        readOnlyTools: new Set(['search_knowledge', 'jira_search_issues', 'confluence_get_page']),
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-2c')
    );
    // Both reads of the first group are in flight before either answers;
    // the act has not started.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect([...gates.keys()].sort()).toEqual(['jira_search_issues', 'search_knowledge']);
    // Finishing them out of order changes nothing about the transcript.
    gates.get('jira_search_issues')!();
    gates.get('search_knowledge')!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(gates.has('jira_create_issue')).toBe(true);
    expect(gates.has('confluence_get_page')).toBe(false);
    gates.get('jira_create_issue')!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    gates.get('confluence_get_page')!();
    const outcome = await run;

    expect(outcome.status).toBe('completed');
    const act = spans.get('jira_create_issue')!;
    expect(act.started).toBeGreaterThan(spans.get('search_knowledge')!.finished);
    expect(act.started).toBeGreaterThan(spans.get('jira_search_issues')!.finished);
    expect(spans.get('confluence_get_page')!.started).toBeGreaterThan(act.finished);
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(
      rows[1].blocks.map((block) => (block.type === 'tool_result' ? block.toolUseId : ''))
    ).toEqual(['tu_a', 'tu_b', 'tu_c', 'tu_d']);
  });

  it('runs several helper bots started in one reply side by side', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-2e');
    const gates = new Map<string, () => void>();
    const delegate: LocalTool = {
      def: { name: 'code_delegate', description: 'delegate', inputSchema: { type: 'object' } },
      concurrent: true,
      async execute(input) {
        const piece = String(input.task);
        await new Promise<void>((resolve) => gates.set(piece, resolve));
        return textResult(`report on ${piece}`);
      },
    };
    const localTools = createLocalToolSet([delegate]);
    const reply: LlmResponse = {
      content: [
        { type: 'tool_use', id: 'tu_a', name: 'code_delegate', input: { task: 'a' } },
        { type: 'tool_use', id: 'tu_b', name: 'code_delegate', input: { task: 'b' } },
      ],
      stopReason: 'tool_use',
      usage: { inputTokens: 20, outputTokens: 8 },
    };
    const run = runChatTurn(
      {
        llm: llmOf(provider([reply, text('Done')])),
        tools: [],
        mcp: null,
        localTools,
        localContext,
        concurrentTools: new Set(localTools.concurrentNames()),
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-2e')
    );
    // Both are at work before either reports.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect([...gates.keys()].sort()).toEqual(['a', 'b']);
    gates.get('b')!();
    gates.get('a')!();
    const outcome = await run;
    expect(outcome.status).toBe('completed');
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(
      rows[1].blocks.map((block) => (block.type === 'tool_result' ? block.content : ''))
    ).toEqual(['report on a', 'report on b']);
  });

  it('keeps the files a tool hands back and announces them on the stream', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-2b');
    const watched = watch(channel);
    const mcp: McpClient = {
      async initialize() {},
      async listTools() {
        return [];
      },
      async callTool() {
        return {
          content: [{ type: 'text', text: 'captured' }],
          isError: false,
          meta: {
            renkeiDocuments: [
              { mediaType: 'image/png', dataBase64: 'aGVsbG8=', title: 'page.png' },
              { mediaType: 'application/pdf', dataBase64: 'aGVsbG8=' },
            ],
          },
        };
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([toolCall('sandbox_browser_screenshot', {}), text('Here you go')])),
        tools: [{ name: 'sandbox_browser_screenshot', description: '', inputSchema: {} }],
        mcp,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-2b')
    );
    expect(outcome.status).toBe('completed');
    const resultsRow = [...fake.rows.values()].find((row) => row.kind === 'tool_results');
    expect(fake.artifacts).toEqual([
      { messageId: resultsRow?.id, filename: 'page.png' },
      { messageId: resultsRow?.id, filename: 'sandbox_browser_screenshot-1-2.pdf' },
    ]);
    const announced = watched.events.filter((event) => event.type === 'artifact');
    expect(announced).toHaveLength(2);
    expect(watched.state().artifacts.map((artifact) => artifact.filename)).toEqual([
      'page.png',
      'sandbox_browser_screenshot-1-2.pdf',
    ]);
  });

  it('answers a tool the chat cannot reach with an error result rather than failing', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-3');
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([toolCall('nowhere', {}), text('ok')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-3')
    );
    expect(outcome.status).toBe('completed');
    const results = [...fake.rows.values()].find((row) => row.kind === 'tool_results');
    expect(results?.blocks[0]).toMatchObject({ type: 'tool_result', isError: true });
  });

  it('stops as canceled when a cancel arrives between tool rounds', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-4');
    let calls = 0;
    const mcp: McpClient = {
      async initialize() {},
      async listTools() {
        return [];
      },
      async callTool() {
        calls += 1;
        channel.requestCancel();
        return { content: [{ type: 'text', text: 'x' }], isError: false, meta: {} };
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([toolCall('a', {}), text('never')])),
        tools: [],
        mcp,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-4')
    );
    expect(calls).toBe(1);
    expect(outcome.status).toBe('canceled');
    expect(fake.outcome()?.status).toBe('canceled');
  });

  it('reports a model error in plain words and fails the turn', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-5');
    const failing: LlmProvider = {
      async complete() {
        return err('rate_limit' as const, { message: 'slow down' });
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(failing),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-5')
    );
    expect(outcome.status).toBe('failed');
    expect(outcome.error).toMatch(/rate-limiting/);
    expect(fake.rows.get('m1')?.status).toBe('failed');
  });

  it('compacts and asks again when the provider says the prompt is too long', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-ctx');
    const systems: string[] = [];
    let calls = 0;
    const tooLongOnce: LlmProvider = {
      async complete(request) {
        systems.push(request.system);
        calls += 1;
        return calls === 1
          ? err('context_length' as const, { message: 'too long' })
          : ok(text('ok'));
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(tooLongOnce),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
        recoverFromContextOverflow: async () => ({
          history: [{ role: 'user', content: [{ type: 'text', text: 'short' }] }],
          system: 'be helpful; summary: …',
        }),
      },
      inputFor('turn-ctx')
    );
    expect(outcome.status).toBe('completed');
    expect(systems).toEqual(['be helpful', 'be helpful; summary: …']);
  });

  it('still retries a dropped connection after compacting for an overflow', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-ctx-net');
    let calls = 0;
    const tooLongThenDropped: LlmProvider = {
      async complete() {
        calls += 1;
        if (calls === 1) return err('context_length' as const, { message: 'too long' });
        if (calls === 2) return err('network' as const, { message: 'stale connection' });
        return ok(text('ok'));
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(tooLongThenDropped),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
        recoverFromContextOverflow: async () => ({
          history: [{ role: 'user', content: [{ type: 'text', text: 'short' }] }],
          system: 'be helpful; summary: …',
        }),
      },
      inputFor('turn-ctx-net')
    );
    expect(outcome.status).toBe('completed');
    expect(calls).toBe(3);
  });

  it('fails with a plain message when the overflow cannot be compacted away', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-ctx-2');
    const tooLong: LlmProvider = {
      async complete() {
        return err('context_length' as const, { message: 'too long' });
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(tooLong),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
        recoverFromContextOverflow: async () => null,
      },
      inputFor('turn-ctx-2')
    );
    expect(outcome.status).toBe('failed');
    expect(outcome.error).toMatch(/too long for the model's context window/);
  });

  it('gives up after the iteration cap and the wall clock', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-6');
    const forever = provider([toolCall('a', {})]);
    const capped = await runChatTurn(
      {
        llm: llmOf(forever),
        tools: [],
        mcp: fakeMcp([]),
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5, maxIterations: 2 },
      },
      inputFor('turn-6')
    );
    expect(capped.status).toBe('failed');
    expect(capped.iterations).toBe(2);

    resetTurnChannels();
    let clock = 0;
    const late = await runChatTurn(
      {
        llm: llmOf(forever),
        tools: [],
        mcp: fakeMcp([]),
        localTools: createLocalToolSet([]),
        localContext,
        channel: openTurnChannel('turn-7'),
        store: fakeStore().store,
        now: () => (clock += 60_000),
        limits: { flushMs: 5, wallClockMs: 90_000 },
      },
      inputFor('turn-7')
    );
    expect(late.status).toBe('interrupted');
  });

  it('reports what it is doing on every heartbeat, so a stuck turn says where', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-stage');
    const model: { release: (() => void) | null } = { release: null };
    let modelCalls = 0;
    const slowProvider: LlmProvider = {
      async complete() {
        modelCalls += 1;
        if (modelCalls > 1) return ok(text('Done'));
        await new Promise<void>((resolve) => {
          model.release = resolve;
        });
        return ok(toolCall('agent_patch_steps', {}));
      },
    };
    const gates = new Map<string, () => void>();
    const mcp: McpClient = {
      async initialize() {},
      async listTools() {
        return [];
      },
      async callTool(name) {
        await new Promise<void>((resolve) => gates.set(name, resolve));
        return { content: [{ type: 'text', text: `result of ${name}` }], isError: false, meta: {} };
      },
    };
    const run = runChatTurn(
      {
        llm: llmOf(slowProvider),
        tools: [],
        mcp,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-stage')
    );
    // A heartbeat tick lands while the model call is still in flight.
    await waitUntil(() => fake.stages.includes('model'));
    model.release?.();
    // ...and again once the reply calls a tool.
    await waitUntil(() => fake.stages.includes('tool:agent_patch_steps'));
    gates.get('agent_patch_steps')!();
    await run;
  });

  it('times out a local tool that never settles, instead of hanging the turn', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-hang');
    const stuck: LocalTool = {
      def: { name: 'local_stuck', description: 'never returns', inputSchema: { type: 'object' } },
      execute: () => new Promise(() => {}),
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([toolCall('local_stuck', {}), text('Recovered')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([stuck]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5, toolTimeoutMs: 20 },
      },
      inputFor('turn-hang')
    );
    expect(outcome.status).toBe('completed');
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    const results = rows.find((row) => row.kind === 'tool_results');
    expect(results?.blocks).toEqual([
      {
        type: 'tool_result',
        toolUseId: 'tu_local_stuck',
        content: expect.stringContaining('local_stuck did not answer within 0s'),
        isError: true,
        // Real clock here (the timeout is a real timer): the time waited, whatever it was.
        durationMs: expect.any(Number),
      },
    ]);
  });

  it("honors a local tool's own longer timeout over the turn's default", async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-patient');
    // The turn's own toolTimeoutMs is far too short for this tool, but the
    // tool declares its own budget — a sub-agent's, in the real code —
    // and the runner must race against THAT, not the turn's default, or
    // it abandons work that was always going to finish in time.
    const patient: LocalTool = {
      def: { name: 'local_patient', description: 'takes a while', inputSchema: { type: 'object' } },
      timeoutMs: 500,
      execute: () => new Promise((resolve) => setTimeout(() => resolve(textResult('done')), 50)),
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([toolCall('local_patient', {}), text('Recovered')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([patient]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5, toolTimeoutMs: 10 },
      },
      inputFor('turn-patient')
    );
    expect(outcome.status).toBe('completed');
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    const results = rows.find((row) => row.kind === 'tool_results');
    expect(results?.blocks).toEqual([
      {
        type: 'tool_result',
        toolUseId: 'tu_local_patient',
        content: 'done',
        durationMs: expect.any(Number),
      },
    ]);
  });
});

describe('runChatTurn suspending on tasks', () => {
  it('ends the turn once the round of a call that suspends is written, without asking the model again', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-suspend');
    const watched = watch(channel);
    let asked = 0;
    const base = provider([toolCall('chat_task_wait', {}), text('should never be asked')]);
    const counting: LlmProvider = {
      ...base,
      complete: (...args) => {
        asked += 1;
        return base.complete(...args);
      },
    };
    const wait: LocalTool = {
      def: { name: 'chat_task_wait', description: 'suspend', inputSchema: { type: 'object' } },
      readOnly: true,
      execute: async () =>
        textResult('Suspended until all of #1 finish.', { [END_TURN_META]: true }),
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(counting),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([wait]),
        localContext,
        readOnlyTools: new Set(['chat_task_wait']),
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-suspend')
    );
    expect(outcome.status).toBe('completed');
    expect(asked).toBe(1);
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    // The call and its answer are kept; no fresh assistant row is opened after them.
    expect(rows.map((row) => row.kind)).toEqual(['assistant', 'tool_results']);
    expect(rows[1]?.blocks).toEqual([
      expect.objectContaining({
        toolUseId: 'tu_chat_task_wait',
        content: 'Suspended until all of #1 finish.',
      }),
    ]);
    expect(watched.events.at(-1)).toMatchObject({ type: 'turn_end', status: 'completed' });
  });

  it('an errored suspend does not end the turn', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-suspend-error');
    const wait: LocalTool = {
      def: { name: 'chat_task_wait', description: 'suspend', inputSchema: { type: 'object' } },
      readOnly: true,
      execute: async () => ({
        content: [{ type: 'text', text: 'No open tasks to wait on.' }],
        isError: true,
        meta: { [END_TURN_META]: true },
      }),
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(
          provider([toolCall('chat_task_wait', {}), text('Nothing to wait for, so here it is.')])
        ),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([wait]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-suspend-error')
    );
    expect(outcome.status).toBe('completed');
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(rows.map((row) => row.kind)).toEqual(['assistant', 'tool_results', 'assistant']);
  });
});

describe('runChatTurn permissions', () => {
  const act = (id: string, name = 'jira_create_issue'): LlmResponse => ({
    content: [{ type: 'tool_use', id, name, input: { summary: 'x' } }],
    stopReason: 'tool_use',
    usage: { inputTokens: 20, outputTokens: 8 },
  });
  const deps = (
    fake: ReturnType<typeof fakeStore>,
    channel: TurnChannel,
    replies: LlmResponse[],
    calls: string[],
    extra: Partial<Parameters<typeof runChatTurn>[0]> = {}
  ): Parameters<typeof runChatTurn>[0] => ({
    llm: llmOf(provider(replies)),
    tools: [],
    mcp: fakeMcp(calls),
    localTools: createLocalToolSet([]),
    localContext,
    readOnlyTools: new Set(['jira_search_issues']),
    permissions: permit({}),
    channel,
    store: fake.store,
    limits: { flushMs: 5, permissionPollMs: 10, permissionWaitMs: 5_000 },
    ...extra,
  });

  it('asks before a call that acts, and runs it once allowed through the channel', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p1');
    const watched = watch(channel);
    const calls: string[] = [];
    const run = runChatTurn(
      deps(fake, channel, [act('tu_1'), text('Filed')], calls),
      inputFor('turn-p1')
    );
    await waitUntil(() => fake.asks.length === 1);
    expect(fake.asks[0]).toEqual({ toolUseId: 'tu_1', name: 'jira_create_issue', messageId: 'm1' });
    expect(watched.state().pendingPermission).toMatchObject({
      toolUseId: 'tu_1',
      name: 'jira_create_issue',
      messageId: 'm1',
    });
    // Nothing has run, and the stream says the call is waiting, not running.
    expect(calls).toEqual([]);
    expect(watched.state().pendingToolCalls).toEqual([]);
    channel.resolveToolPermission('tu_1', 'once');
    const outcome = await run;
    expect(outcome.status).toBe('completed');
    expect(calls).toEqual(['jira_create_issue:{"summary":"x"}']);
    expect(fake.cleared()).toBe(1);
    expect(watched.state().pendingPermission).toBeNull();
    const decided = watched.events.find((event) => event.type === 'tool_permission_decided');
    expect(decided).toMatchObject({ toolUseId: 'tu_1', decision: 'once' });
  });

  it('never asks for a read, or for a tool on the always-allowed list', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p2');
    const calls: string[] = [];
    const outcome = await runChatTurn(
      deps(
        fake,
        channel,
        [act('tu_r', 'jira_search_issues'), act('tu_w', 'webex_send_message'), text('Done')],
        calls,
        { permissions: permit({ allow: ['webex_send_message'] }) }
      ),
      inputFor('turn-p2')
    );
    expect(outcome.status).toBe('completed');
    expect(fake.asks).toEqual([]);
    expect(calls).toHaveLength(2);
  });

  it('refuses a blocked tool without asking, even when the model calls it from memory', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p2b');
    const watched = watch(channel);
    const calls: string[] = [];
    const outcome = await runChatTurn(
      deps(fake, channel, [act('tu_1', 'jira_delete_issue'), text('Understood')], calls, {
        permissions: permit({ deny: ['jira_delete_issue'] }),
      }),
      inputFor('turn-p2b')
    );
    expect(outcome.status).toBe('completed');
    expect(fake.asks).toEqual([]);
    expect(calls).toEqual([]);
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(rows[1].blocks[0]).toMatchObject({
      type: 'tool_result',
      toolUseId: 'tu_1',
      isError: true,
      content: expect.stringContaining('blocked'),
    });
    expect(watched.events.some((event) => event.type === 'tool_permission_request')).toBe(false);
  });

  it('refuses a tool the chat goes without, with its own words and no ask', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p2t');
    const watched = watch(channel);
    const calls: string[] = [];
    const outcome = await runChatTurn(
      deps(fake, channel, [act('tu_1', 'chat_memory_remember'), text('Understood')], calls, {
        permissions: {
          ...permit({}),
          unavailable: new Map([['chat_memory_remember', 'This is a temporary chat.']]),
        },
      }),
      inputFor('turn-p2t')
    );
    expect(outcome.status).toBe('completed');
    expect(fake.asks).toEqual([]);
    expect(calls).toEqual([]);
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(rows[1].blocks[0]).toMatchObject({
      type: 'tool_result',
      toolUseId: 'tu_1',
      isError: true,
      content: 'This is a temporary chat.',
    });
    expect(watched.events.some((event) => event.type === 'tool_permission_request')).toBe(false);
  });

  it('refuses the plain tool a preview stands in front of — even an always-allowed one — and names the preview', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p2c');
    const watched = watch(channel);
    const calls: string[] = [];
    const outcome = await runChatTurn(
      deps(fake, channel, [act('tu_1', 'outlook_send_mail'), text('Understood')], calls, {
        permissions: {
          // Even "always allow" cannot let the plain tool past its card.
          ...permit({ allow: ['outlook_send_mail'] }),
          previewOnly: new Map([['outlook_send_mail', 'outlook_send_mail_preview']]),
        },
      }),
      inputFor('turn-p2c')
    );
    expect(outcome.status).toBe('completed');
    expect(fake.asks).toEqual([]);
    expect(calls).toEqual([]);
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(rows[1].blocks[0]).toMatchObject({
      type: 'tool_result',
      toolUseId: 'tu_1',
      isError: true,
      content: expect.stringContaining('outlook_send_mail_preview'),
    });
    expect(watched.events.some((event) => event.type === 'tool_permission_request')).toBe(false);
  });

  it('runs nothing unasked when no permission policy is given', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p3');
    const calls: string[] = [];
    const outcome = await runChatTurn(
      deps(fake, channel, [act('tu_1'), text('Done')], calls, { permissions: undefined }),
      inputFor('turn-p3')
    );
    expect(outcome.status).toBe('completed');
    expect(fake.asks).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('remembers "always" for the rest of the turn', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p4');
    const calls: string[] = [];
    const run = runChatTurn(
      deps(fake, channel, [act('tu_1'), act('tu_2'), text('Done')], calls),
      inputFor('turn-p4')
    );
    await waitUntil(() => fake.asks.length === 1);
    channel.resolveToolPermission('tu_1', 'always');
    const outcome = await run;
    expect(outcome.status).toBe('completed');
    expect(fake.asks).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it('"allow in this chat" lets the rest of the turn call the tool unasked, like "always"', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p4c');
    const calls: string[] = [];
    const run = runChatTurn(
      deps(fake, channel, [act('tu_1'), act('tu_2'), text('Done')], calls),
      inputFor('turn-p4c')
    );
    await waitUntil(() => fake.asks.length === 1);
    channel.resolveToolPermission('tu_1', 'chat');
    expect((await run).status).toBe('completed');
    expect(fake.asks).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it('"block in this chat" refuses this call and every later one to the tool without asking', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p4d');
    const calls: string[] = [];
    const run = runChatTurn(
      deps(fake, channel, [act('tu_1'), act('tu_2'), text('Understood')], calls),
      inputFor('turn-p4d')
    );
    await waitUntil(() => fake.asks.length === 1);
    channel.resolveToolPermission('tu_1', 'deny-chat');
    expect((await run).status).toBe('completed');
    expect(fake.asks).toHaveLength(1);
    expect(calls).toEqual([]);
    const results = [...fake.rows.values()]
      .filter((row) => row.kind === 'tool_results')
      .flatMap((row) => row.blocks);
    expect(results).toEqual([
      expect.objectContaining({ toolUseId: 'tu_1', isError: true }),
      expect.objectContaining({ toolUseId: 'tu_2', isError: true }),
    ]);
  });

  it('a tool the organization locks asks every time: always-allowed or not, and "always" doesn\'t stick', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p4e');
    const calls: string[] = [];
    const run = runChatTurn(
      deps(fake, channel, [act('tu_1'), act('tu_2'), text('Done')], calls, {
        permissions: permit({ allow: ['jira_create_issue'], locked: ['jira_create_issue'] }),
      }),
      inputFor('turn-p4e')
    );
    await waitUntil(() => fake.asks.length === 1);
    expect(fake.asks[0]).toMatchObject({ toolUseId: 'tu_1', locked: true });
    channel.resolveToolPermission('tu_1', 'always');
    await waitUntil(() => fake.asks.length === 2);
    channel.resolveToolPermission('tu_2', 'once');
    expect((await run).status).toBe('completed');
    expect(calls).toHaveLength(2);
  });

  it('a read tool runs unasked, unless the organization locks it or this chat makes it ask', async () => {
    const read = (id: string): LlmResponse => act(id, 'jira_search_issues');
    const cases: [Parameters<typeof permit>[0], boolean][] = [
      [{}, false],
      [{ locked: ['jira_search_issues'] }, true],
      [{ ask: ['jira_search_issues'] }, true],
    ];
    for (const [sketch, asks] of cases) {
      const fake = fakeStore();
      const id = `turn-read-${String(asks)}-${Object.keys(sketch).join('')}`;
      const channel = openTurnChannel(id);
      const calls: string[] = [];
      const run = runChatTurn(
        deps(fake, channel, [read('tu_1'), text('Found')], calls, {
          permissions: permit(sketch),
        }),
        inputFor(id)
      );
      if (asks) {
        await waitUntil(() => fake.asks.length === 1);
        channel.resolveToolPermission('tu_1', 'once');
      }
      expect((await run).status).toBe('completed');
      expect(fake.asks).toHaveLength(asks ? 1 : 0);
      expect(calls).toHaveLength(1);
    }
  });

  it('in Auto mode only a high-risk tool asks; the rest run unasked', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p4f');
    const calls: string[] = [];
    const run = runChatTurn(
      deps(
        fake,
        channel,
        [act('tu_1', 'code_git_push'), act('tu_2', 'github_merge_pull_request'), text('Done')],
        calls,
        {
          permissions: permit({ autoHighRisk: ['github_merge_pull_request'] }),
        }
      ),
      inputFor('turn-p4f')
    );
    await waitUntil(() => fake.asks.length === 1);
    expect(fake.asks[0]).toMatchObject({ toolUseId: 'tu_2', name: 'github_merge_pull_request' });
    expect(calls).toHaveLength(1);
    channel.resolveToolPermission('tu_2', 'once');
    expect((await run).status).toBe('completed');
    expect(calls).toHaveLength(2);
  });

  it('feeds the model a refusal instead of running a denied call', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p5');
    const watched = watch(channel);
    const calls: string[] = [];
    const run = runChatTurn(
      deps(fake, channel, [act('tu_1'), text('Understood')], calls),
      inputFor('turn-p5')
    );
    await waitUntil(() => fake.asks.length === 1);
    // Answered on the row alone — another replica's route — and found by the poll.
    fake.decideOnRow('deny');
    const outcome = await run;
    expect(outcome.status).toBe('completed');
    expect(calls).toEqual([]);
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(rows[1].blocks[0]).toMatchObject({
      type: 'tool_result',
      toolUseId: 'tu_1',
      isError: true,
      content: expect.stringContaining('declined'),
    });
    expect(watched.events.some((event) => event.type === 'tool_call_start')).toBe(false);
  });

  it('retries a model call that fails before any output right after a denial', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p5b');
    const calls: string[] = [];
    let modelCalls = 0;
    // The reply that follows the tool round is a pooled connection's first
    // use since the ask started — exactly what a gateway between us and
    // the provider tends to have quietly dropped by the time a person
    // actually gets to Deny. It fails outright, before a single byte
    // reaches the channel; the runner should retry it rather than fail
    // the whole turn over a refusal the person just answered correctly.
    const staleThenFine: LlmProvider = {
      async complete() {
        modelCalls += 1;
        if (modelCalls === 1) return ok(act('tu_1'));
        if (modelCalls === 2) return err('network' as const, { message: 'stale connection' });
        return ok(text('Understood'));
      },
    };
    const run = runChatTurn(
      deps(fake, channel, [], calls, { llm: llmOf(staleThenFine) }),
      inputFor('turn-p5b')
    );
    await waitUntil(() => fake.asks.length === 1);
    fake.decideOnRow('deny');
    const outcome = await run;
    expect(outcome.status).toBe('completed');
    expect(modelCalls).toBe(3);
    expect(calls).toEqual([]);
  });

  it('gives up waiting when the permission budget runs out, without failing the turn', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p6');
    const calls: string[] = [];
    const outcome = await runChatTurn(
      deps(fake, channel, [act('tu_1'), text('Noted')], calls, {
        limits: { flushMs: 5, permissionPollMs: 10, permissionWaitMs: 30 },
      }),
      inputFor('turn-p6')
    );
    expect(outcome.status).toBe('completed');
    expect(calls).toEqual([]);
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(rows[1].blocks[0]).toMatchObject({
      type: 'tool_result',
      isError: true,
      content: expect.stringContaining('in time'),
    });
    expect(fake.pending()).toBeNull();
  });

  it('does not count the wait against the wall clock', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p7');
    const calls: string[] = [];
    let clock = 0;
    const run = runChatTurn(
      deps(fake, channel, [act('tu_1'), text('Done')], calls, {
        now: () => clock,
        limits: { flushMs: 5, permissionPollMs: 10, permissionWaitMs: 5_000, wallClockMs: 100 },
      }),
      inputFor('turn-p7')
    );
    await waitUntil(() => fake.asks.length === 1);
    // An hour passes while the person is away, then they allow it.
    clock = 3_600_000;
    channel.resolveToolPermission('tu_1', 'once');
    const outcome = await run;
    expect(outcome.status).toBe('completed');
    expect(calls).toHaveLength(1);
  });

  it('ends as canceled when Stop arrives while waiting', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-p8');
    const calls: string[] = [];
    const run = runChatTurn(
      deps(fake, channel, [act('tu_1'), text('Done')], calls),
      inputFor('turn-p8')
    );
    await waitUntil(() => fake.asks.length === 1);
    channel.requestCancel();
    const outcome = await run;
    expect(outcome.status).toBe('canceled');
    expect(calls).toEqual([]);
    expect(fake.pending()).toBeNull();
  });
});

describe('runChatTurn on a reply that said nothing', () => {
  it('retries a thinking-only max_tokens reply instead of finishing on it', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-trunc-1');
    const watched = watch(channel);
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([silentThinking('still working through it...'), text('Here you go.')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-trunc-1')
    );
    expect(outcome.status).toBe('completed');
    expect(outcome.iterations).toBe(2);
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(rows.map((row) => `${row.role}:${row.kind}`)).toEqual([
      'assistant:assistant',
      'user:nudge',
      'assistant:assistant',
    ]);
    const state = watched.state();
    expect(state.messages.map((message) => message.kind)).toEqual([
      'assistant',
      'nudge',
      'assistant',
    ]);
    expect(state.messages[2].blocks).toEqual([{ type: 'text', text: 'Here you go.' }]);
  });

  it('retries a thinking-only reply that stopped naturally too, not only on max_tokens', async () => {
    // The model can decide to stop right after thinking, with an
    // ordinary end_turn — the person still gets nothing to read, and
    // this happened turn after turn (each needing a fresh "continue"
    // from the person) before this fix, not just once mid-thought.
    const fake = fakeStore();
    const channel = openTurnChannel('turn-trunc-1b');
    const outcome = await runChatTurn(
      {
        llm: llmOf(
          provider([silentThinking('let me think about this...', 'end_turn'), text('Here you go.')])
        ),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-trunc-1b')
    );
    expect(outcome.status).toBe('completed');
    expect(outcome.iterations).toBe(2);
    const nudges = [...fake.rows.values()].filter((row) => row.kind === 'nudge');
    expect(nudges).toHaveLength(1);
  });

  it('gives up after MAX_SILENT_RETRIES and finishes the turn as it stands', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-trunc-2');
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([silentThinking('thinking...')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-trunc-2')
    );
    expect(outcome.status).toBe('completed');
    // The first reply plus one retry per MAX_SILENT_RETRIES (2), then it
    // stops trying and completes on the last (still empty) reply.
    expect(outcome.iterations).toBe(3);
    const nudges = [...fake.rows.values()].filter((row) => row.kind === 'nudge');
    expect(nudges).toHaveLength(2);
  });

  it('does not retry a max_tokens reply that already said something', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-trunc-3');
    const outcome = await runChatTurn(
      {
        llm: llmOf(
          provider([
            {
              content: [{ type: 'text', text: 'Here is what I have so far, cut off mid-' }],
              stopReason: 'max_tokens',
              usage: { inputTokens: 20, outputTokens: 4096 },
            },
          ])
        ),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-trunc-3')
    );
    expect(outcome.status).toBe('completed');
    expect(outcome.iterations).toBe(1);
    expect([...fake.rows.values()].some((row) => row.kind === 'nudge')).toBe(false);
  });
});

describe('runChatTurn on a request that fails mid-argument-stream', () => {
  it('keeps the partial JSON on the persisted block instead of a blank input', async () => {
    // A real provider streams a tool call's arguments piece by piece
    // (block_start with an empty `{}` placeholder, then input_json_delta
    // chunks) before the request as a whole resolves. If the request
    // fails or drops after the arguments finished streaming but before
    // the provider signals the call is done, the runner must not have
    // discarded what it already saw.
    const fake = fakeStore();
    const channel = openTurnChannel('turn-partial-1');
    const droppedMidStream: LlmProvider = {
      async complete() {
        throw new Error('not used — this test drives stream() directly');
      },
      async stream(_request, options) {
        options.onEvent({ type: 'message_start' });
        options.onEvent({
          type: 'block_start',
          index: 0,
          block: { type: 'tool_use', id: 'tu_1', name: 'agent_patch_steps', input: {} },
        });
        options.onEvent({ type: 'input_json_delta', index: 0, partialJson: '{"name": "Test' });
        options.onEvent({ type: 'input_json_delta', index: 0, partialJson: 'Step"}' });
        // The connection drops here — no block_stop, no message_end.
        return err('network' as const);
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(droppedMidStream),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-partial-1')
    );
    expect(outcome.status).toBe('failed');
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(rows[0].blocks[0]).toEqual({
      type: 'tool_use',
      id: 'tu_1',
      name: 'agent_patch_steps',
      input: {},
      partialJson: '{"name": "TestStep"}',
    });
  });
});

describe('runChatTurn on a tool call cut off by the output-token ceiling', () => {
  it('refuses the call with a clear reason instead of silently ending the turn on it', async () => {
    // Unlike the mid-stream drop above, the request itself completes: the
    // model simply ran out of room while still emitting this call's JSON.
    // The accumulator (stream-accumulator.ts) resolves that the lenient
    // way, same as a genuinely empty-input call — `{}` — so the only
    // telltale is the raw partialJson the mirror saw stream by, which
    // never parses. Left unhandled, `toolUses.length > 0` but
    // `stopReason !== 'tool_use'` used to skip the tool round outright:
    // the call was never run AND never refused, so the turn just ended
    // as if nothing had been asked.
    const fake = fakeStore();
    const channel = openTurnChannel('turn-truncated-1');
    let calls = 0;
    const cutOffMidCall: LlmProvider = {
      async complete() {
        throw new Error('not used — this test drives stream() directly');
      },
      async stream(_request, options) {
        calls += 1;
        if (calls === 1) {
          options.onEvent({ type: 'message_start' });
          options.onEvent({
            type: 'block_start',
            index: 0,
            block: { type: 'tool_use', id: 'tu_big', name: 'agent_create', input: {} },
          });
          options.onEvent({
            type: 'input_json_delta',
            index: 0,
            partialJson: '{"name": "Big Bot", "steps": [{"id": "s1"',
          });
          // No block_stop for this block — the provider hit its output
          // ceiling mid-argument and went straight to message_end.
          const usage = { inputTokens: 10, outputTokens: 500 };
          options.onEvent({ type: 'message_end', stopReason: 'max_tokens', usage });
          return ok({
            content: [{ type: 'tool_use', id: 'tu_big', name: 'agent_create', input: {} }],
            stopReason: 'max_tokens' as const,
            usage,
          });
        }
        // Retried, told why, and this time it fits: a normal reply.
        const usage = { inputTokens: 10, outputTokens: 5 };
        options.onEvent({ type: 'message_start' });
        options.onEvent({ type: 'block_start', index: 0, block: { type: 'text', text: '' } });
        options.onEvent({ type: 'text_delta', index: 0, text: 'Retrying smaller.' });
        options.onEvent({ type: 'block_stop', index: 0 });
        options.onEvent({ type: 'message_end', stopReason: 'end_turn', usage });
        return ok({
          content: [{ type: 'text', text: 'Retrying smaller.' }],
          stopReason: 'end_turn' as const,
          usage,
        });
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(cutOffMidCall),
        tools: [{ name: 'agent_create', description: '', inputSchema: {} }],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-truncated-1')
    );
    expect(outcome.status).toBe('completed');
    const results = [...fake.rows.values()].find((row) => row.kind === 'tool_results');
    expect(results?.blocks[0]).toMatchObject({
      type: 'tool_result',
      toolUseId: 'tu_big',
      isError: true,
      content: expect.stringContaining('cut off'),
    });
  });
});

describe('runChatTurn logs every tool call attempt', () => {
  it('logs the attempt and outcome at debug, whether the call ran or was refused', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-log-1');
    const calls: string[] = [];
    const logged: { message: string; fields: Record<string, unknown>; level?: string }[] = [];
    const echo: LocalTool = {
      def: { name: 'local_echo', description: 'echo', inputSchema: { type: 'object' } },
      async execute(input) {
        return textResult(`echo ${String(input.value)}`);
      },
    };
    const run = runChatTurn(
      {
        llm: llmOf(
          provider([
            toolCall('jira_create_issue', { summary: 'x' }),
            toolCall('local_echo', { value: 1 }),
            text('Done'),
          ])
        ),
        tools: [{ name: 'jira_create_issue', description: '', inputSchema: {} }],
        mcp: fakeMcp(calls),
        localTools: createLocalToolSet([echo]),
        localContext,
        // jira_create_issue is not in readOnlyTools, so it needs asking —
        // deny it to exercise the refused path in the same test.
        permissions: permit({}),
        readOnlyTools: new Set(['local_echo']),
        channel,
        store: fake.store,
        log: (message, fields, level) => logged.push({ message, fields, level }),
        limits: { flushMs: 5, permissionWaitMs: 10_000, permissionPollMs: 5 },
      },
      inputFor('turn-log-1')
    );
    // Deny the ask as soon as it appears.
    await waitUntil(() => fake.asks.length === 1);
    fake.decideOnRow('deny');
    await run;
    const byMessage = (needle: string) => logged.filter((row) => row.message.includes(needle));
    const refused = byMessage('was not run in');
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({ level: 'debug', fields: { tool: 'jira_create_issue' } });
    const attempts = byMessage('the model called');
    expect(attempts.map((row) => row.fields.tool)).toEqual(['local_echo']);
    expect(attempts[0]).toMatchObject({ level: 'debug', fields: { local: true } });
    const outcomes = byMessage('answered in');
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      level: 'debug',
      fields: { tool: 'local_echo', isError: false },
    });
  });
});

describe('runChatTurn logs the actual request on a model error', () => {
  it('attaches the plain-text, redacted-nowhere request body — not just the error kind/message', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-log-model-error');
    const logged: { message: string; fields: Record<string, unknown>; level?: string }[] = [];
    const rejecting: LlmProvider = {
      async complete() {
        return err('invalid_request' as const, {
          message: 'OpenAI-compatible endpoint 400: bad request',
          cause: {
            summary: 'POST https://x/y\n{"model":"<redacted>"}',
            url: 'https://api.openai.com/v1/chat/completions',
            headers: { authorization: 'Bearer sk-real-secret', 'content-type': 'application/json' },
            request: { model: 'gpt-6-astra-1', messages: [{ role: 'user', content: 'hi' }] },
          },
        });
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(rejecting),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        log: (message, fields, level) => logged.push({ message, fields, level }),
        limits: { flushMs: 5 },
      },
      inputFor('turn-log-model-error')
    );
    expect(outcome.status).toBe('failed');
    const errorLog = logged.find((row) => row.message.includes('the model could not answer'));
    expect(errorLog).toMatchObject({ level: 'error', fields: { kind: 'invalid_request' } });
    // Plain text, not secure() — no credential ever lives in a request
    // body, so there is nothing here worth the encrypt-at-rest treatment.
    const requestField = errorLog?.fields.request;
    expect(typeof requestField).toBe('string');
    const parsed: { model?: unknown; messages?: unknown } = JSON.parse(
      typeof requestField === 'string' ? requestField : '{}'
    );
    expect(parsed.model).toBe('gpt-6-astra-1');
    expect(Array.isArray(parsed.messages)).toBe(true);

    // The URL rides plain; the credential-bearing header is masked, every
    // other header is plain.
    expect(errorLog?.fields.url).toBe('https://api.openai.com/v1/chat/completions');
    const headers = errorLog?.fields.headers as
      | { authorization?: { _secure?: boolean; value?: string }; 'content-type'?: unknown }
      | undefined;
    expect(headers?.authorization?._secure).toBe(true);
    expect(headers?.authorization?.value).toBe('Bearer sk-real-secret');
    expect(headers?.['content-type']).toBe('application/json');
  });

  it('gives a model call only the time the turn has left, and ends the turn as out of time when that runs out', async () => {
    const timeouts: (number | undefined)[] = [];
    const slow: LlmProvider = {
      async complete(request) {
        timeouts.push(request.timeoutMs);
        return err('timeout' as const, { message: 'request timed out' });
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(slow),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel: openTurnChannel('turn-out-of-time'),
        store: fakeStore().store,
        now: () => 0,
        limits: { flushMs: 5, wallClockMs: 90_000 },
      },
      inputFor('turn-out-of-time')
    );
    expect(timeouts).toEqual([90_000]);
    expect(outcome).toMatchObject({ status: 'interrupted', error: OUT_OF_TIME_ERROR });
  });

  it('fails a turn whose model call timed out with time still left in the turn', async () => {
    const slow: LlmProvider = {
      async complete() {
        return err('timeout' as const, { message: 'request timed out' });
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(slow),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel: openTurnChannel('turn-call-timeout'),
        store: fakeStore().store,
        now: () => 0,
        limits: { flushMs: 5 },
      },
      inputFor('turn-call-timeout')
    );
    expect(outcome.status).toBe('failed');
  });
});

describe('runChatTurn in auto mode', () => {
  const doneTool: LocalTool = {
    def: { name: 'task_complete', description: 'done', inputSchema: { type: 'object' } },
    readOnly: true,
    async execute() {
      return textResult('Noted.');
    },
  };
  const autoContinue = {
    doneTool: 'task_complete',
    nudge: 'Carry on.',
    maxContinues: 3,
    subagentTool: 'code_delegate',
  };
  const delegateTool: LocalTool = {
    def: {
      name: 'code_delegate',
      description: 'delegate to a helper bot',
      inputSchema: { type: 'object' },
    },
    readOnly: true,
    async execute() {
      return textResult('Helper bot done.');
    },
  };
  const lookTool: LocalTool = {
    def: { name: 'local_look', description: 'look around', inputSchema: { type: 'object' } },
    readOnly: true,
    async execute() {
      return textResult('nothing yet');
    },
  };

  it('nudges the model on when a reply ends without task_complete, then completes once it is called', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-auto-1');
    const watched = watch(channel);
    const outcome = await runChatTurn(
      {
        llm: llmOf(
          provider([
            toolCall('code_delegate', {}),
            text('Still working on it.'),
            toolCall('task_complete', { outcome: 'done', summary: 'All done.' }),
            text('Finished: the tests pass.'),
          ])
        ),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([doneTool, delegateTool]),
        localContext,
        autoContinue,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-auto-1')
    );
    expect(outcome.status).toBe('completed');
    expect(outcome.iterations).toBe(4);
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    // The first reply (a tool call), its result, the reply that stops
    // without finishing, the nudge in the person's place, the reply that
    // called task_complete, its result, and the final reply.
    expect(rows.map((row) => `${row.role}:${row.kind}`)).toEqual([
      'assistant:assistant',
      'user:tool_results',
      'assistant:assistant',
      'user:nudge',
      'assistant:assistant',
      'user:tool_results',
      'assistant:assistant',
    ]);
    expect(rows[3].blocks).toEqual([{ type: 'text', text: 'Carry on.' }]);
    expect(rows[6].blocks).toEqual([{ type: 'text', text: 'Finished: the tests pass.' }]);
    const state = watched.state();
    expect(state.messages.map((message) => message.kind)).toEqual([
      'assistant',
      'tool_results',
      'assistant',
      'nudge',
      'assistant',
      'tool_results',
      'assistant',
    ]);
    expect(state.messages[3].blocks).toEqual([{ type: 'text', text: 'Carry on.' }]);
    expect(state.turn?.status).toBe('completed');
  });

  it('does not nudge a reply that never touched a tool — a plain answer, not unfinished work', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-auto-1b');
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([text('No, those are gitignored; only the tests are committed.')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([doneTool, lookTool]),
        localContext,
        autoContinue,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-auto-1b')
    );
    expect(outcome.status).toBe('completed');
    expect(outcome.iterations).toBe(1);
    expect([...fake.rows.values()].some((row) => row.kind === 'nudge')).toBe(false);
  });

  it('gives up after maxContinues nudges and completes the turn as it stands', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-auto-2');
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([toolCall('code_delegate', {}), text('Still thinking about it.')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([doneTool, delegateTool]),
        localContext,
        autoContinue,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-auto-2')
    );
    expect(outcome.status).toBe('completed');
    // The sub-agent call, its result, the reply plus one per nudge.
    expect(outcome.iterations).toBe(5);
    const nudges = [...fake.rows.values()].filter((row) => row.kind === 'nudge');
    expect(nudges).toHaveLength(3);
  });

  it('does not nudge a turn that only called ordinary tools, never a helper bot', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-auto-2b');
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([toolCall('local_look', {}), text('Looked around; all set.')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([doneTool, delegateTool, lookTool]),
        localContext,
        autoContinue,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-auto-2b')
    );
    expect(outcome.status).toBe('completed');
    // The tool call, its result, and the final reply — no nudge in between.
    expect(outcome.iterations).toBe(2);
    expect([...fake.rows.values()].some((row) => row.kind === 'nudge')).toBe(false);
  });

  it('does not nudge a turn that was stopped, and never without autoContinue', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-auto-3');
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([text('Not done, but no auto mode.')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([doneTool]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-auto-3')
    );
    expect(outcome.status).toBe('completed');
    expect(outcome.iterations).toBe(1);
    expect([...fake.rows.values()].some((row) => row.kind === 'nudge')).toBe(false);
  });

  it('runs act tools without asking in Auto mode when none is high risk, and still refuses a blocked one', async () => {
    const fake = fakeStore();
    const calls: string[] = [];
    const channel = openTurnChannel('turn-auto-4');
    const outcome = await runChatTurn(
      {
        llm: llmOf(
          provider([
            toolCall('jira_create_issue', { summary: 'x' }),
            toolCall('outlook_send_mail', { to: 'a' }),
            text('Done'),
          ])
        ),
        tools: [],
        mcp: fakeMcp(calls),
        localTools: createLocalToolSet([]),
        localContext,
        permissions: permit({ deny: ['outlook_send_mail'], autoHighRisk: [] }),
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-auto-4')
    );
    expect(outcome.status).toBe('completed');
    expect(fake.asks).toEqual([]);
    expect(calls).toEqual(['jira_create_issue:{"summary":"x"}']);
    const refusal = [...fake.rows.values()]
      .filter((row) => row.kind === 'tool_results')
      .flatMap((row) => row.blocks)
      .find((block) => block.type === 'tool_result' && block.toolUseId === 'tu_outlook_send_mail');
    expect(refusal && refusal.type === 'tool_result' ? refusal.isError : null).toBe(true);
  });
});

describe('runChatTurn on shutdown', () => {
  /** A model that answers only when its call is aborted — a reply still streaming when the process goes. */
  function hangingProvider(): LlmProvider & { calls: () => number } {
    let calls = 0;
    return {
      calls: () => calls,
      async complete() {
        throw new Error('stream is expected');
      },
      stream(_request, options) {
        calls += 1;
        return new Promise((resolve) => {
          options.signal?.addEventListener('abort', () => resolve(err('aborted' as const)), {
            once: true,
          });
        });
      },
    };
  }

  it('suspends a reply mid-stream: the row stays, no turn_end, nothing finished', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-s1');
    const watched = watch(channel);
    const model = hangingProvider();
    const suspend = new AbortController();
    const run = runChatTurn(
      {
        llm: llmOf(model),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        suspendSignal: suspend.signal,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-s1')
    );
    await waitUntil(() => model.calls() === 1);
    suspend.abort();
    const outcome = await run;
    expect(outcome.status).toBe('suspended');
    expect(fake.suspensions).toEqual([1]);
    expect(fake.outcome()).toBeNull();
    expect(watched.events.some((event) => event.type === 'turn_end')).toBe(false);
    expect(channel.closed).toBe(true);
    // The reply's row is still streaming: the resume drops it and asks again.
    expect(fake.rows.get('m1')?.status ?? 'streaming').toBe('streaming');
  });

  it('walks away from a tool round in flight, leaving the calls unanswered for the resume', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-s2');
    let started = 0;
    const stuck: LocalTool = {
      def: { name: 'code_run', description: 'never returns', inputSchema: { type: 'object' } },
      execute: () => {
        started += 1;
        return new Promise(() => {});
      },
    };
    const suspend = new AbortController();
    const run = runChatTurn(
      {
        llm: llmOf(provider([toolCall('code_run', { command: 'pnpm test' }), text('never')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([stuck]),
        localContext,
        suspendSignal: suspend.signal,
        channel,
        store: fake.store,
        limits: { flushMs: 5, toolTimeoutMs: 300 },
      },
      inputFor('turn-s2')
    );
    await waitUntil(() => started === 1);
    suspend.abort();
    const outcome = await run;
    expect(outcome.status).toBe('suspended');
    expect(fake.suspensions).toEqual([1]);
    const rows = [...fake.rows.values()].sort((a, b) => a.seq - b.seq);
    expect(rows.some((row) => row.kind === 'tool_results')).toBe(false);
    const reply = rows.find((row) => row.role === 'assistant');
    expect(reply?.status).toBe('complete');
    expect(reply?.blocks.some((block) => block.type === 'tool_use')).toBe(true);
  });

  it('keeps no stop listener per round, however many rounds the turn takes', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-s-listeners');
    const read: LocalTool = {
      def: { name: 'code_read', description: 'reads', inputSchema: { type: 'object' } },
      execute: async () => ({ content: [{ type: 'text', text: 'ok' }], isError: false, meta: {} }),
    };
    const live = new Map<AbortSignal, number>();
    const add = jest.spyOn(AbortSignal.prototype, 'addEventListener');
    const remove = jest.spyOn(AbortSignal.prototype, 'removeEventListener');
    add.mockImplementation(function (this: AbortSignal, ...args) {
      if (args[0] === 'abort') live.set(this, (live.get(this) ?? 0) + 1);
      return EventTarget.prototype.addEventListener.apply(this, args);
    });
    remove.mockImplementation(function (this: AbortSignal, ...args) {
      if (args[0] === 'abort') live.set(this, (live.get(this) ?? 0) - 1);
      return EventTarget.prototype.removeEventListener.apply(this, args);
    });
    try {
      const outcome = await runChatTurn(
        {
          llm: llmOf(
            provider([...Array.from({ length: 5 }, () => toolCall('code_read', {})), text('done')])
          ),
          tools: [],
          mcp: null,
          localTools: createLocalToolSet([read]),
          localContext,
          suspendSignal: new AbortController().signal,
          channel,
          store: fake.store,
          limits: { flushMs: 5 },
        },
        inputFor('turn-s-listeners')
      );
      expect(outcome.status).toBe('completed');
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
    expect(Math.max(0, ...live.values())).toBeLessThanOrEqual(1);
  });

  it('leaves the turn for a resume when Stop and shutdown both come during a tool round', async () => {
    // The Stop is on the turn row too (the cancel route writes it first),
    // so the resume ends the turn canceled; this process only walks away.
    const fake = fakeStore();
    const channel = openTurnChannel('turn-s2b');
    let started = 0;
    const stuck: LocalTool = {
      def: { name: 'code_run', description: 'never returns', inputSchema: { type: 'object' } },
      execute: () => {
        started += 1;
        return new Promise(() => {});
      },
    };
    const suspend = new AbortController();
    const run = runChatTurn(
      {
        llm: llmOf(provider([toolCall('code_run', { command: 'pnpm test' }), text('never')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([stuck]),
        localContext,
        suspendSignal: suspend.signal,
        channel,
        store: fake.store,
        limits: { flushMs: 5, toolTimeoutMs: 300 },
      },
      inputFor('turn-s2b')
    );
    await waitUntil(() => started === 1);
    channel.requestCancel();
    suspend.abort();
    const outcome = await run;
    expect(outcome.status).toBe('suspended');
    expect(fake.suspensions).toEqual([1]);
    expect(fake.outcome()).toBeNull();
  });

  it('suspends while parked behind a permission ask, leaving the ask on the row', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-s3');
    const calls: string[] = [];
    const suspend = new AbortController();
    const act: LlmResponse = {
      content: [{ type: 'tool_use', id: 'tu_1', name: 'jira_create_issue', input: {} }],
      stopReason: 'tool_use',
      usage: { inputTokens: 20, outputTokens: 8 },
    };
    const run = runChatTurn(
      {
        llm: llmOf(provider([act, text('Filed')])),
        tools: [],
        mcp: fakeMcp(calls),
        localTools: createLocalToolSet([]),
        localContext,
        permissions: permit({}),
        suspendSignal: suspend.signal,
        channel,
        store: fake.store,
        limits: { flushMs: 5, permissionPollMs: 10, permissionWaitMs: 5_000 },
      },
      inputFor('turn-s3')
    );
    await waitUntil(() => fake.asks.length === 1);
    suspend.abort();
    const outcome = await run;
    expect(outcome.status).toBe('suspended');
    expect(calls).toEqual([]);
    expect(fake.cleared()).toBe(0);
    expect(fake.pending()).toMatchObject({ toolUseId: 'tu_1', decision: null });
  });

  it('suspends at once when the signal fired before the loop began', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-s4');
    const model = hangingProvider();
    const suspend = new AbortController();
    suspend.abort();
    const outcome = await runChatTurn(
      {
        llm: llmOf(model),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        suspendSignal: suspend.signal,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-s4')
    );
    expect(outcome.status).toBe('suspended');
    expect(model.calls()).toBe(0);
    expect(fake.suspensions).toEqual([0]);
  });
});

describe('runChatTurn resumed', () => {
  it('carries the seed on: iterations count from where they were, tokens add up', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-r1');
    const calls: string[] = [];
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([toolCall('a', {}), toolCall('b', {}), text('done')])),
        tools: [],
        mcp: fakeMcp(calls),
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5, maxIterations: 4 },
      },
      {
        ...inputFor('turn-r1'),
        resume: {
          startedAt: Date.now() - 1_000,
          iterations: 3,
          continues: 0,
          silentRetries: 0,
          spawnedSubagent: false,
          taskDone: false,
          inputTokens: 100,
          outputTokens: 50,
        },
      }
    );
    // The fourth model call ran its tool; a fifth would pass the cap.
    expect(calls).toEqual(['a:{}']);
    expect(outcome.status).toBe('failed');
    expect(outcome.iterations).toBe(4);
    expect(outcome.inputTokens).toBe(120);
    expect(outcome.outputTokens).toBe(58);
  });

  it('gives a resumed turn whose clock has run out a floor of time to answer', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-r2');
    const outcome = await runChatTurn(
      {
        llm: llmOf(provider([text('Picked up.')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5, wallClockMs: 10 * 60_000 },
      },
      {
        ...inputFor('turn-r2'),
        resume: {
          startedAt: Date.now() - 60 * 60_000,
          iterations: 1,
          continues: 0,
          silentRetries: 0,
          spawnedSubagent: false,
          taskDone: false,
          inputTokens: 0,
          outputTokens: 0,
        },
      }
    );
    expect(outcome.status).toBe('completed');
    expect(outcome.iterations).toBe(2);
  });
});

describe('runChatTurn Stop while a tool call runs', () => {
  it('ends the turn at once even for a tool that ignores the signal, leaving the call unanswered', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-stop1');
    const watched = watch(channel);
    let started = 0;
    const stuck: LocalTool = {
      def: { name: 'code_run', description: 'never returns', inputSchema: { type: 'object' } },
      execute: () => {
        started += 1;
        return new Promise(() => {});
      },
    };
    const run = runChatTurn(
      {
        llm: llmOf(provider([toolCall('code_run', { command: 'sleep 200' }), text('never')])),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([stuck]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5, toolTimeoutMs: 300 },
      },
      inputFor('turn-stop1')
    );
    await waitUntil(() => started === 1);
    const stoppedAt = Date.now();
    channel.requestCancel();
    const outcome = await run;
    expect(outcome.status).toBe('canceled');
    expect(Date.now() - stoppedAt).toBeLessThan(250);
    expect(fake.outcome()?.status).toBe('canceled');
    const rows = [...fake.rows.values()];
    expect(rows.some((row) => row.kind === 'tool_results')).toBe(false);
    expect(watched.events.at(-1)).toMatchObject({ type: 'turn_end', status: 'canceled' });
  });

  it('hands every call the turn’s signal, which Stop fires', async () => {
    const fake = fakeStore();
    const channel = openTurnChannel('turn-stop2');
    let seen: AbortSignal | undefined;
    const listening: LocalTool = {
      def: {
        name: 'code_run',
        description: 'stops on the signal',
        inputSchema: { type: 'object' },
      },
      execute: (_input, context) =>
        new Promise((resolve) => {
          seen = context.signal;
          context.signal?.addEventListener('abort', () =>
            resolve(textResult('The command was stopped.'))
          );
        }),
    };
    const mcpSignals: (AbortSignal | undefined)[] = [];
    const mcp: McpClient = {
      async initialize() {},
      async listTools() {
        return [];
      },
      async callTool(_name, _args, _timeoutMs, signal) {
        mcpSignals.push(signal);
        return { content: [{ type: 'text', text: 'ok' }], isError: false, meta: {} };
      },
    };
    const run = runChatTurn(
      {
        llm: llmOf(
          provider([
            {
              content: [
                { type: 'tool_use', id: 'tu_read', name: 'jira_get_issue', input: {} },
                { type: 'tool_use', id: 'tu_run', name: 'code_run', input: {} },
              ],
              stopReason: 'tool_use',
              usage: { inputTokens: 1, outputTokens: 1 },
            },
            text('never'),
          ])
        ),
        tools: [],
        mcp,
        localTools: createLocalToolSet([listening]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-stop2')
    );
    await waitUntil(() => seen !== undefined);
    expect(seen?.aborted).toBe(false);
    expect(mcpSignals).toHaveLength(1);
    expect(mcpSignals[0]).toBe(seen);
    channel.requestCancel();
    const outcome = await run;
    expect(outcome.status).toBe('canceled');
    expect(seen?.aborted).toBe(true);
  });
});

describe('attachmentBlocksOfMeta', () => {
  const budget = () => ({ blocks: 0, base64Chars: 0 });
  // Five MB of decoded bytes is 5 * 1_048_576 bytes, about 6.99M base64 characters.
  const bigBase64 = Buffer.alloc(5 * 1_048_576 + 1).toString('base64');
  const smallBase64 = Buffer.alloc(1024).toString('base64');

  it('passes a document under 5 MB to the model', () => {
    const blocks = attachmentBlocksOfMeta(
      {
        renkeiDocuments: [
          { mediaType: 'application/pdf', dataBase64: smallBase64, title: 'small.pdf' },
        ],
      },
      budget(),
      DEFAULT_TURN_LIMITS
    );
    expect(blocks).toEqual([
      {
        type: 'document',
        mediaType: 'application/pdf',
        dataBase64: smallBase64,
        title: 'small.pdf',
      },
    ]);
  });

  it('leaves out a document over 5 MB and keeps the rest', () => {
    const blocks = attachmentBlocksOfMeta(
      {
        renkeiDocuments: [
          { mediaType: 'application/pdf', dataBase64: bigBase64, title: 'big.pdf' },
          { mediaType: 'application/pdf', dataBase64: smallBase64, title: 'small.pdf' },
        ],
      },
      budget(),
      DEFAULT_TURN_LIMITS
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ type: 'document', title: 'small.pdf' });
  });
});

describe('runChatTurn saving the reply while it streams', () => {
  it('lands the finished reply last, even when a timed save of the streamed one is still writing', async () => {
    // The flush timer saves what has streamed so far; the finished reply
    // is saved once the request resolves. A timed save still writing when
    // the final one starts must not land after it, or the row keeps the
    // streamed blocks: a tool call's `{}` placeholder instead of its
    // arguments, drawn as a step with no subject.
    const fake = fakeStore();
    const saves: string[] = [];
    let slowSaves = 1;
    const inner = fake.store.flushAssistant;
    fake.store.flushAssistant = async (id, blocks, patch) => {
      const label = JSON.stringify(blocks);
      if (slowSaves > 0 && !patch.status) {
        slowSaves -= 1;
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      saves.push(label);
      await inner(id, blocks, patch);
    };
    const channel = openTurnChannel('turn-flush-order');
    const streamed: LlmProvider = {
      async complete() {
        throw new Error('not used: this test drives stream()');
      },
      async stream(_request, options) {
        options.onEvent({ type: 'message_start' });
        options.onEvent({ type: 'block_start', index: 0, block: { type: 'text', text: '' } });
        options.onEvent({ type: 'text_delta', index: 0, text: 'Hel' });
        // Long enough for the timer to start a save of "Hel".
        await new Promise((resolve) => setTimeout(resolve, 20));
        return ok(text('Hello there'));
      },
    };
    const outcome = await runChatTurn(
      {
        llm: llmOf(streamed),
        tools: [],
        mcp: null,
        localTools: createLocalToolSet([]),
        localContext,
        channel,
        store: fake.store,
        limits: { flushMs: 5 },
      },
      inputFor('turn-flush-order')
    );
    expect(outcome.status).toBe('completed');
    // Whatever was still writing has had its time.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(fake.rows.get('m1')?.blocks).toEqual([{ type: 'text', text: 'Hello there' }]);
    expect(saves[0]).toContain('"Hel"');
    expect(saves.at(-1)).toContain('Hello there');
  });
});
