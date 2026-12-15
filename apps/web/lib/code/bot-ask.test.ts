/* eslint-disable @typescript-eslint/consistent-type-assertions -- a bot with only the fields the tool reads */
/**
 * A bot asked in a code space: what it may call there, what it is told,
 * who may be asked, and that its report is the call's answer.
 */

jest.mock('@/lib/agents/access-grants', () => ({ resolveAgentUse: jest.fn() }));
jest.mock('@/lib/chat/agent-asks', () => ({
  isChatMember: jest.fn(async () => false),
  addChatMember: jest.fn(async () => ({ ok: true, agentName: 'Reviewer' })),
  listAskableAgents: jest.fn(async () => []),
}));

import { ok } from '@campfhir/safe-functions/helpers';
import type { LlmProvider, LlmResponse, ResolvedLlm } from '@renkei/agent-llm';
import { registerDataStore, resetDataStore } from '@renkei/db';
import { fakeDataStore } from '@renkei/db/testing';
import { resolveAgentUse } from '@/lib/agents/access-grants';
import { addChatMember, isChatMember, listAskableAgents } from '@/lib/chat/agent-asks';
import { resourceCipher } from '@/lib/chat/content-crypto';
import { textResult, type LocalTool, type LocalToolContext } from '@/lib/chat/local-tools';
import {
  READS_ONLY,
  botCodeTools,
  botSystemPrompt,
  codeAskBotTool,
  codeBotsBrief,
  isHostTool,
} from './bot-ask';

const BOT = '00000000-0000-4000-8000-0000000000b1';
const OTHER = '00000000-0000-4000-8000-0000000000b2';
const SPACE = '00000000-0000-4000-8000-0000000000c1';

const testCipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});

const called: string[] = [];
const tool = (name: string, readOnly = false): LocalTool => ({
  def: { name, description: name, inputSchema: { type: 'object' } },
  ...(readOnly ? { readOnly: true } : {}),
  async execute() {
    called.push(name);
    return textResult(`${name} ran`);
  },
});

const TOOLS = [
  tool('code_read_file', true),
  tool('code_grep', true),
  tool('code_git_status', true),
  tool('code_write_file'),
  tool('code_run'),
  tool('code_git_commit'),
  tool('code_git_push'),
  tool('code_git_reset'),
  tool('code_delegate'),
];

const names = (tools: LocalTool[]) => tools.map((each) => each.def.name);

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

const llmOf = (p: LlmProvider): ResolvedLlm => ({
  provider: p,
  modelConfigId: 'model-1',
  providerName: 'anthropic',
  model: 'claude-x',
  maxOutputTokens: 4096,
});

const calls = (...tools: string[]): LlmResponse => ({
  content: tools.map((name, index) => ({ type: 'tool_use', id: `u${index}`, name, input: {} })),
  stopReason: 'tool_use',
  usage: { inputTokens: 3, outputTokens: 2 },
});
const done = (text: string): LlmResponse => ({
  content: [{ type: 'text', text }],
  stopReason: 'end_turn',
  usage: { inputTokens: 3, outputTokens: 2 },
});

const context = (llm: ResolvedLlm, extra: Partial<LocalToolContext> = {}): LocalToolContext => ({
  subject: 'ann',
  chatId: 'c',
  cipher: testCipher,
  spaceId: SPACE,
  readOnly: false,
  llm,
  toolUseId: 'call-1',
  ...extra,
});

const bot = (patch: Record<string, unknown> = {}) => ({
  agent: {
    id: BOT,
    name: 'Reviewer',
    instructions: 'Review code for clarity.',
    guardrails: 'Never touch generated files.',
    llmModelId: null,
    enabled: true,
    ...patch,
  },
  ownerSubject: 'ann',
  viewerIsOwner: true,
  grant: null,
});

/** The space's team: the bot's grants, or nobody. */
function team(grants: { mayWrite: boolean; mayUseGit: boolean } | null) {
  registerDataStore(
    fakeDataStore({
      chatAgents: {
        findSpaceAgent: async (spaceId, agentId) =>
          grants && agentId === BOT
            ? { spaceId, agentId, addedBy: 'ann', createdAt: new Date(0), ...grants }
            : null,
        listSpaceAgents: async (spaceId) =>
          grants
            ? [{ spaceId, agentId: BOT, addedBy: 'ann', createdAt: new Date(0), ...grants }]
            : [],
      },
    })
  );
}

const ask = (options: { addressed?: string | null; host?: boolean } = {}) =>
  codeAskBotTool(TOOLS, {
    chat: { id: 'c', title: 'Tidy up', spaceId: SPACE },
    addressedAgentId: options.addressed ?? null,
    host: options.host
      ? {
          defs: [{ name: 'github_create_pull_request', description: '', inputSchema: {} }],
          call: async (name) => {
            called.push(name);
            return textResult('opened');
          },
        }
      : null,
  });

beforeEach(() => {
  called.length = 0;
  jest.mocked(resolveAgentUse).mockReset();
  jest.mocked(resolveAgentUse).mockResolvedValue(bot() as never);
  jest.mocked(isChatMember).mockResolvedValue(false);
  jest.mocked(addChatMember).mockClear();
});
afterEach(() => resetDataStore());

describe('what a bot may call in a code space', () => {
  it('always reads, and nothing else until the space says so', () => {
    expect(names(botCodeTools(TOOLS, READS_ONLY))).toEqual([
      'code_read_file',
      'code_grep',
      'code_git_status',
    ]);
  });

  it('may change files and run commands, without git, when only that is granted', () => {
    expect(names(botCodeTools(TOOLS, { mayWrite: true, mayUseGit: false }))).toEqual([
      'code_read_file',
      'code_grep',
      'code_git_status',
      'code_write_file',
      'code_run',
    ]);
  });

  it('may commit and push, without changing files, when only git is granted', () => {
    expect(names(botCodeTools(TOOLS, { mayWrite: false, mayUseGit: true }))).toEqual([
      'code_read_file',
      'code_grep',
      'code_git_status',
      'code_git_commit',
      'code_git_push',
    ]);
  });

  it('never throws work away or hands work on, whatever it is granted', () => {
    const all = names(botCodeTools(TOOLS, { mayWrite: true, mayUseGit: true }));
    expect(all).not.toContain('code_git_reset');
    expect(all).not.toContain('code_delegate');
  });

  it('the repository host’s tools are GitHub’s and Bitbucket’s, not their preview cards', () => {
    expect(isHostTool('github_create_pull_request')).toBe(true);
    expect(isHostTool('bitbucket_list_pipelines')).toBe(true);
    expect(isHostTool('github_create_pull_request_preview')).toBe(false);
    expect(isHostTool('jira_get_issue')).toBe(false);
  });

  it('is told who it is, who asked, its own instructions and rules, and what it may do', () => {
    const prompt = botSystemPrompt(bot().agent, READS_ONLY, 'Ann Lee (ann@example.com)');
    expect(prompt).toContain('You are Reviewer');
    expect(prompt).toContain('Ann Lee (ann@example.com) asked you');
    expect(prompt).toContain('You may only read here');
    expect(prompt).toContain('Review code for clarity.');
    expect(prompt).toContain('Never touch generated files.');
  });
});

describe('code_ask_bot', () => {
  it('a bot on the team works on the files and its report is the answer', async () => {
    team({ mayWrite: true, mayUseGit: false });
    const llm = llmOf(provider([calls('code_read_file', 'code_write_file'), done('Renamed x.')]));
    const result = await ask().execute(
      { agent_id: BOT, name: 'Reviewer', task: 'Rename x' },
      context(llm)
    );
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result.content)).toContain('Renamed x.');
    expect(called).toEqual(['code_read_file', 'code_write_file']);
    // Asked here, it is in the chat from now on.
    expect(addChatMember).toHaveBeenCalledWith('ann', expect.objectContaining({ id: 'c' }), BOT);
  });

  it('a call the space did not grant is refused to the bot, and nothing runs', async () => {
    team({ mayWrite: false, mayUseGit: false });
    const llm = llmOf(provider([calls('code_write_file', 'code_git_push'), done('Could not.')]));
    await ask().execute({ agent_id: BOT, name: 'Reviewer', task: 'Rename x' }, context(llm));
    expect(called).toEqual([]);
  });

  it('with git granted the bot reaches the repository host on the asking person’s access', async () => {
    team({ mayWrite: false, mayUseGit: true });
    const llm = llmOf(provider([calls('github_create_pull_request'), done('Opened.')]));
    await ask({ host: true }).execute(
      { agent_id: BOT, name: 'Reviewer', task: 'Open the PR' },
      context(llm)
    );
    expect(called).toEqual(['github_create_pull_request']);
  });

  it('without git granted the host’s tools are not the bot’s', async () => {
    team({ mayWrite: true, mayUseGit: false });
    const llm = llmOf(provider([calls('github_create_pull_request'), done('Could not.')]));
    await ask({ host: true }).execute(
      { agent_id: BOT, name: 'Reviewer', task: 'Open the PR' },
      context(llm)
    );
    expect(called).toEqual([]);
  });

  it('while the organization is read-only a granted bot still only reads', async () => {
    team({ mayWrite: true, mayUseGit: true });
    const llm = llmOf(provider([calls('code_write_file'), done('Could not.')]));
    await ask().execute(
      { agent_id: BOT, name: 'Reviewer', task: 'Rename x' },
      context(llm, { readOnly: true })
    );
    expect(called).toEqual([]);
  });

  it('a bot that is neither on the team nor in the chat is refused, with what to do', async () => {
    team(null);
    const llm = llmOf(provider([done('never asked')]));
    const result = await ask().execute(
      { agent_id: BOT, name: 'Reviewer', task: 'Rename x' },
      context(llm)
    );
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('address it with @');
    expect(addChatMember).not.toHaveBeenCalled();
  });

  it('the bot the person addressed is asked though it is on no team, and only reads', async () => {
    team(null);
    const llm = llmOf(provider([calls('code_read_file', 'code_write_file'), done('Read it.')]));
    const result = await ask({ addressed: BOT }).execute(
      { agent_id: BOT, name: 'Reviewer', task: 'Read main.ts' },
      context(llm)
    );
    expect(result.isError).toBeFalsy();
    expect(called).toEqual(['code_read_file']);
  });

  it('a message addressed to one bot is not handed to another', async () => {
    team({ mayWrite: true, mayUseGit: true });
    const llm = llmOf(provider([done('never asked')]));
    const result = await ask({ addressed: OTHER }).execute(
      { agent_id: BOT, name: 'Reviewer', task: 'Rename x' },
      context(llm)
    );
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('different bot');
  });

  it('a bot the person may not ask, or one switched off, is refused', async () => {
    team({ mayWrite: true, mayUseGit: true });
    const llm = llmOf(provider([done('never asked')]));
    jest.mocked(resolveAgentUse).mockResolvedValueOnce(null);
    const unknown = await ask().execute({ agent_id: BOT, name: 'R', task: 'x' }, context(llm));
    expect(unknown.isError).toBe(true);
    jest.mocked(resolveAgentUse).mockResolvedValueOnce(bot({ enabled: false }) as never);
    const off = await ask().execute({ agent_id: BOT, name: 'R', task: 'x' }, context(llm));
    expect(JSON.stringify(off.content)).toContain('turned off');
  });
});

describe('what a code space’s chat is told about bots', () => {
  const askable = (id: string, name: string, patch: Record<string, unknown> = {}) => ({
    id,
    name,
    description: null,
    ownerName: null,
    onTeam: false,
    inChat: false,
    ...patch,
  });

  it('nothing, for a person with no bot to ask', async () => {
    team(null);
    jest.mocked(listAskableAgents).mockResolvedValueOnce([]);
    expect(
      await codeBotsBrief({ subject: 'ann', chatId: 'c', spaceId: SPACE, addressedAgentId: null })
    ).toBeNull();
  });

  it('the team’s bots with what each may do; a bot elsewhere is not named', async () => {
    team({ mayWrite: true, mayUseGit: false });
    jest
      .mocked(listAskableAgents)
      .mockResolvedValueOnce([
        askable(BOT, 'Reviewer', { onTeam: true }),
        askable(OTHER, 'Scheduler'),
      ]);
    const read = await codeBotsBrief({
      subject: 'ann',
      chatId: 'c',
      spaceId: SPACE,
      addressedAgentId: null,
    });
    expect(read?.brief).toContain(`Reviewer (id ${BOT}; may change files, no git)`);
    expect(read?.brief).not.toContain('Scheduler');
  });

  it('an addressed bot is named as the one to hand the message to; one the person cannot ask is dropped', async () => {
    team(null);
    jest.mocked(listAskableAgents).mockResolvedValue([askable(BOT, 'Reviewer')]);
    const read = await codeBotsBrief({
      subject: 'ann',
      chatId: 'c',
      spaceId: SPACE,
      addressedAgentId: BOT,
    });
    expect(read?.addressedAgentId).toBe(BOT);
    expect(read?.brief).toContain('addressed this message to Reviewer');
    expect(read?.brief).toContain('not on this space’s team: reads only');
    const stranger = await codeBotsBrief({
      subject: 'ann',
      chatId: 'c',
      spaceId: SPACE,
      addressedAgentId: OTHER,
    });
    expect(stranger?.addressedAgentId).toBeNull();
  });
});
