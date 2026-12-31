/**
 * A chat turn from the message sent to the reply saved, on a test database
 * (start-turn.ts's executeChatTurn and executeTurnBody): what is prepared
 * before the model runs, and what each way out of it leaves on the rows.
 * The model is scripted and the connectors' tools are given, so nothing
 * leaves the process. What the loop itself does is turn-runner.test.ts's.
 */

jest.mock('next/server', () => ({ after: jest.fn() }));
jest.mock('@renkei/agent-llm', () => ({
  ...jest.requireActual('@renkei/agent-llm'),
  resolveAgentLlm: jest.fn(),
}));
jest.mock('./tool-surface', () => ({
  ...jest.requireActual('./tool-surface'),
  resolveChatToolSurface: jest.fn(),
}));
// The chat's content key: a fixed one, as the test enrolls no person's keys.
jest.mock('./chat-keys', () => {
  const cipher = jest.requireActual('./content-crypto').resourceCipher({
    id: '00000000-0000-4000-8000-00000000c1fe',
    key: Buffer.alloc(32, 7),
  });
  return {
    ...jest.requireActual('./chat-keys'),
    cipherFor: jest.fn(async () => cipher),
    chatCipherById: jest.fn(async () => cipher),
  };
});
// A test's own tool beside the chat's (`extraTools`).
jest.mock('./chat-local-tools', () => ({
  ...jest.requireActual('./chat-local-tools'),
  chatLocalTools: jest.fn(async (...args: unknown[]) => [
    ...(await jest.requireActual('./chat-local-tools').chatLocalTools(...args)),
    ...extraTools,
  ]),
}));
jest.mock('./compaction', () => ({
  ...jest.requireActual('./compaction'),
  compactChat: jest.fn(),
}));
jest.mock('./reply-notification', () => ({ notifyChatReplyDesktop: jest.fn() }));

import { err, ok } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import {
  resolveAgentLlm,
  type LlmErrorKind,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  type ResolvedLlm,
} from '@renkei/agent-llm';
import { getDataStore, resetActorCache } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { invalidateSettingsCache, setOrgSettings } from '@renkei/settings';
import { readPersonContext } from '@renkei/agents/person-context';
import { INTERVIEW_OPENER } from '@/lib/context/interview';
import { beginShutdown, resetShutdownForTests } from '@/lib/shutdown';
import { startTestDelegate } from '@/lib/test-support/delegate';
import { compactChat } from './compaction';
import type { LocalTool, LocalToolContext } from './local-tools';
import { notifyChatReplyDesktop } from './reply-notification';
import { startChatTurn } from './start-turn';
import { resolveChatToolSurface, type ChatToolSurface } from './tool-surface';

const ME = 'execute-turn-me';
const MODEL = '00000000-0000-4000-8000-0000000000e1';

let extraTools: LocalTool[] = [];

useTestDataStore();

beforeEach(async () => {
  extraTools = [];
  jest.mocked(notifyChatReplyDesktop).mockClear();
  jest.mocked(compactChat).mockReset();
  const store = getDataStore();
  // The model the turn is recorded against, on the roster as the admin page
  // adds one. Its key is never read: resolveAgentLlm is the script's.
  const created = await store.llmModels.create(MODEL, {
    label: 'Scripted',
    provider: 'anthropic',
    model: 'claude-x',
    baseUrl: null,
    settings: {},
    encryptedSecrets: 'unused',
    enabled: true,
    isDefault: true,
  });
  if (created !== 'created') throw new Error(`model not created: ${created}`);
  // The person, as signing in records them.
  await store.identities.upsert({
    subject: ME,
    email: 'ada@example.com',
    displayName: 'Ada Lovelace',
    idpGroups: [],
  });
  resetActorCache();
});

afterEach(() => {
  resetShutdownForTests();
  invalidateSettingsCache();
});

type Answer = Result<LlmResponse, LlmErrorKind>;

const said = (text: string): Answer =>
  ok({
    content: [{ type: 'text', text }],
    stopReason: 'end_turn',
    usage: { inputTokens: 3, outputTokens: 2 },
  });

const calls = (name: string): Answer =>
  ok({
    content: [{ type: 'tool_use', id: `call-${name}`, name, input: {} }],
    stopReason: 'tool_use',
    usage: { inputTokens: 3, outputTokens: 2 },
  });

/**
 * A model that gives `answers` in turn, keeping what it was asked. The
 * chat's title is asked for apart (chat-title-tools.ts) and answered with
 * nothing, out of the script.
 */
function scriptedModel(answers: Answer[]) {
  const asked: LlmRequest[] = [];
  const provider: LlmProvider = {
    async complete(request) {
      if (request.system.startsWith('You title a chat')) return said('');
      asked.push(request);
      return answers[Math.min(asked.length - 1, answers.length - 1)];
    },
  };
  const llm: ResolvedLlm = {
    provider,
    modelConfigId: MODEL,
    providerName: 'anthropic',
    model: 'claude-x',
    maxOutputTokens: 4096,
  };
  jest.mocked(resolveAgentLlm).mockResolvedValue(ok(llm));
  return asked;
}

/** The connectors' tools for the turn: none unless a test gives some. */
function givenTools(more: Partial<ChatToolSurface> = {}) {
  const release = jest.fn(async () => {});
  jest.mocked(resolveChatToolSurface).mockResolvedValue({
    tools: [],
    discoverable: [],
    readOnlyTools: new Set(),
    previewOnly: new Map(),
    blockedPreviews: new Set(),
    widgetResourceUris: new Map(),
    mcp: null,
    release,
    ...more,
  });
  return release;
}

/** A tool of the test's own, offered beside the chat's. */
function givenLocalTool(
  name: string,
  execute: (context: LocalToolContext) => Promise<string>
): void {
  extraTools.push({
    def: { name, description: name, inputSchema: { type: 'object' } },
    // Read-only, so the turn runs it without asking the person first.
    readOnly: true,
    async execute(_input, context) {
      return {
        content: [{ type: 'text', text: await execute(context) }],
        isError: false,
        meta: {},
      };
    },
  });
}

async function newChat(kind: 'chat' | 'about' = 'chat'): Promise<string> {
  return getDataStore().chats.create({
    kind,
    ownerSubject: ME,
    spaceId: null,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
    temporary: false,
  });
}

/** Sends `text` in a new chat and runs the turn it starts to its end. */
async function send(text: string, kind: 'chat' | 'about' = 'chat') {
  const chatId = await newChat(kind);
  const deferred: { run?: () => Promise<void> } = {};
  const started = await startChatTurn({
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a turn reads only the subject and roles
    session: { subject: ME, roles: [] } as unknown as Parameters<
      typeof startChatTurn
    >[0]['session'],
    chatId,
    text,
    defer: (task) => {
      deferred.run = task;
    },
  });
  if (!started.ok) throw new Error(`the turn did not start: ${started.err.type}`);
  if (!deferred.run) throw new Error('the turn was not handed on to run');
  await deferred.run();
  const { turnId, assistantMessageId } = started.val;
  const store = getDataStore();
  const turn = await store.chatThreads.getTurn(chatId, turnId);
  const rows = await store.chatThreads.listTurnMessages(turnId);
  return { chatId, turn, reply: rows.find((row) => row.id === assistantMessageId) };
}

describe('a turn that runs', () => {
  it('saves the reply, ends the turn completed, closes the tools and tells the person', async () => {
    const asked = scriptedModel([said('Hello, Ada.')]);
    const release = givenTools();

    const { chatId, turn, reply } = await send('hello');

    expect(asked).toHaveLength(1);
    expect(turn).toMatchObject({ status: 'completed', error: null });
    expect(reply?.status).toBe('complete');
    expect(release).toHaveBeenCalledTimes(1);
    expect(notifyChatReplyDesktop).toHaveBeenCalledWith(
      expect.objectContaining({ ownerSubject: ME, chatId })
    );
  });

  it("names the person to the chat's tools, by name and email", async () => {
    scriptedModel([calls('whoami'), said('done')]);
    givenTools();
    let actor: string | undefined;
    givenLocalTool('whoami', async (context) => {
      actor = context.actor?.actor;
      return 'noted';
    });

    const { turn } = await send('who am I?');

    expect(turn?.status).toBe('completed');
    expect(actor).toBe('Ada Lovelace (ada@example.com)');
  });

  it("keeps the turn's tools open while work it started goes on, and closes them when it ends", async () => {
    scriptedModel([calls('start_background'), said('started')]);
    const release = givenTools();
    let letGo = () => {};
    givenLocalTool('start_background', async (context) => {
      letGo = context.holdTurn?.() ?? letGo;
      return 'started';
    });

    const { turn } = await send('start it');

    expect(turn?.status).toBe('completed');
    expect(release).not.toHaveBeenCalled();
    letGo();
    await new Promise((resolve) => setImmediate(resolve));
    expect(release).toHaveBeenCalledTimes(1);
    // Letting go twice closes nothing twice.
    letGo();
    await new Promise((resolve) => setImmediate(resolve));
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("folds the chat's older messages and asks again when the model says it is too long", async () => {
    const asked = scriptedModel([err('context_length', { message: 'too long' }), said('Folded.')]);
    givenTools();
    jest
      .mocked(compactChat)
      .mockResolvedValueOnce({ summaryId: 'summary-1', foldedCount: 4, throughSeq: 1 });

    const { turn } = await send('hello');

    expect(compactChat).toHaveBeenCalledTimes(1);
    expect(asked).toHaveLength(2);
    expect(turn?.status).toBe('completed');
  });

  it('fails the reply with the reason when there was nothing to fold', async () => {
    const asked = scriptedModel([err('context_length', { message: 'too long' })]);
    givenTools();
    jest.mocked(compactChat).mockResolvedValueOnce(null);

    const { turn, reply } = await send('hello');

    expect(asked).toHaveLength(1);
    expect(turn?.status).toBe('failed');
    expect(turn?.error).toMatch(/too long for the model's context window/);
    expect(reply?.status).toBe('failed');
  });
});

describe('a turn that never reaches the model', () => {
  it("is refused with the organization's reason when a PHI tool is in reach of an uncovered model", async () => {
    await setOrgSettings({ phiConnectorsRequireCoveredModel: true });
    invalidateSettingsCache();
    const asked = scriptedModel([said('should not be asked')]);
    const release = givenTools({
      tools: [
        { name: 'mirth_list_channels', description: 'list', inputSchema: { type: 'object' } },
      ],
    });

    const { turn, reply } = await send('list the channels');

    expect(asked).toHaveLength(0);
    expect(turn?.status).toBe('failed');
    expect(turn?.error).toMatch(/requires a BAA-covered model when Mirth tools are in reach/);
    expect(reply?.status).toBe('failed');
    expect(reply?.error).toBe(turn?.error);
    expect(release).toHaveBeenCalledTimes(1);
    expect(notifyChatReplyDesktop).not.toHaveBeenCalled();
  });

  it('fails with a plain line when something breaks while it is prepared', async () => {
    const asked = scriptedModel([said('should not be asked')]);
    jest.mocked(resolveChatToolSurface).mockRejectedValue(new Error('connector list unreadable'));

    const { turn, reply } = await send('hello');

    expect(asked).toHaveLength(0);
    expect(turn).toMatchObject({ status: 'failed', error: 'The reply could not be started.' });
    expect(reply?.status).toBe('failed');
  });

  it('is left for another process to resume when this one goes down while preparing it', async () => {
    const asked = scriptedModel([said('should not be asked')]);
    jest.mocked(resolveChatToolSurface).mockImplementation(async () => {
      void beginShutdown(5_000);
      // The turn's own listener aborts it on the next tick.
      await new Promise((resolve) => setImmediate(resolve));
      throw new Error('the pool is closing');
    });

    const { turn, reply } = await send('hello');

    expect(asked).toHaveLength(0);
    // Marked for the resume sweep, with nothing finished: the rows stay as
    // a resume reads them (turn-recovery.ts).
    expect(turn).toMatchObject({ status: 'running', suspendedAt: expect.any(Date) });
    expect(reply?.status).toBe('streaming');
  });
});

describe('the conversation that asks a person about themselves', () => {
  it('is given only the form and their own document, and what they told it before', async () => {
    const asked = scriptedModel([said('What is your role?')]);
    givenTools({
      tools: [{ name: 'jira_search', description: 'search', inputSchema: { type: 'object' } }],
    });
    jest.mocked(resolveChatToolSurface).mockClear();

    const { turn } = await send(INTERVIEW_OPENER, 'about');

    expect(turn?.status).toBe('completed');
    // No connector is opened for it, whatever the person has connected.
    expect(resolveChatToolSurface).not.toHaveBeenCalled();
    expect(asked[0].tools?.map((tool) => tool.name).sort()).toEqual([
      'chat_ask_form',
      'renkei_get_my_context',
      'renkei_set_my_context',
    ]);
    expect(asked[0].system).toContain('renkei_set_my_context');
    expect(notifyChatReplyDesktop).not.toHaveBeenCalled();
  });

  it('saves what it learned without asking first, and is on the ledger as theirs under user_context', async () => {
    // Their document is sealed under their own key: a delegate on this test's database.
    const delegate = await startTestDelegate();
    await delegate.enrollPerson(ME);
    const ledger = jest.spyOn(getDataStore().usage, 'recordLlmCall');
    scriptedModel([
      ok({
        content: [
          {
            type: 'tool_use',
            id: 'save-1',
            name: 'renkei_set_my_context',
            input: { markdown: '# Role\n\nRuns the analytical engine.' },
          },
        ],
        stopReason: 'tool_use',
        usage: { inputTokens: 3, outputTokens: 2 },
      }),
      said('Saved.'),
    ]);
    givenTools();

    const { turn } = await send(
      'My answers:\n\nQ: Role?\nA: I run the analytical engine.',
      'about'
    );

    expect(turn?.status).toBe('completed');
    expect((await readPersonContext(ME)).markdown).toBe('# Role\n\nRuns the analytical engine.');
    expect(ledger).toHaveBeenCalledWith(
      expect.objectContaining({ subject: ME, purpose: 'user_context' })
    );
    expect(ledger).not.toHaveBeenCalledWith(expect.objectContaining({ purpose: 'chat' }));
    ledger.mockRestore();
    await delegate.stop();
  });

  it('is titled as what it is and kept out of the list of their chats', async () => {
    scriptedModel([said('What is your role?')]);
    givenTools();

    const { chatId } = await send(INTERVIEW_OPENER, 'about');

    const store = getDataStore();
    expect((await store.chats.findAbout(ME))?.id).toBe(chatId);
    expect((await store.chats.findAbout(ME))?.title).toBe('About you');
    expect(await store.chats.listOwned(ME, { limit: 10 })).toEqual([]);
  });
});
