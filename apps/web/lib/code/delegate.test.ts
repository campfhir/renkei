/* eslint-disable @typescript-eslint/consistent-type-assertions -- a null db for fakes that never touch it */
/**
 * The delegate loop against a fake model: it runs the sub-agent's tool
 * calls itself, keeps them out of the answer (only the report comes
 * back), and records the run — start, progress per model call, and the
 * whole transcript at the end — when the turn hands it a recorder.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { LlmProvider, LlmResponse, ResolvedLlm } from '@renkei/agent-llm';
import type { LlmCallModel } from '@renkei/agents/runs';
import { textResult, type LocalTool, type LocalToolContext } from '@/lib/chat/local-tools';
import type { SubagentRecorder } from '@/lib/chat/subagent-runs';
import { SUBAGENT_HEARTBEAT_MS, retryDelayMs } from '@/lib/chat/subagent';
import {
  DELEGATE_AUTO_DEFAULT_STEPS,
  DELEGATE_AUTO_MAX_STEPS,
  DELEGATE_AUTO_TOOL_TIMEOUT_MS,
  DELEGATE_AUTO_WALL_CLOCK_MS,
  DELEGATE_DEFAULT_STEPS,
  DELEGATE_MAX_STEPS,
  DELEGATE_TOOL_TIMEOUT_MS,
  DELEGATE_WALL_CLOCK_MS,
  codeDelegateTool,
  matchSubagentModel,
  subagentBranchName,
  subagentPushTool,
  type OpenSubagentCheckout,
  type SubagentModelChoice,
} from './delegate';
import { resourceCipher } from '@/lib/chat/content-crypto';

/** A chat key for the fixtures: the ciphers under test only care that one is there. */
const testCipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});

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

const llmOf = (p: LlmProvider, modelConfigId = 'model-1', model = 'claude-x'): ResolvedLlm => ({
  provider: p,
  modelConfigId,
  providerName: 'anthropic',
  model,
  maxOutputTokens: 4096,
});

const done = (text: string): LlmResponse => ({
  content: [{ type: 'text', text }],
  stopReason: 'end_turn',
  usage: { inputTokens: 3, outputTokens: 2 },
});

const ROSTER: SubagentModelChoice[] = [
  { id: 'model-1', label: 'Best', provider: 'anthropic', model: 'claude-x', isDefault: true },
  { id: 'model-2', label: 'Fast', provider: 'anthropic', model: 'claude-fast', isDefault: false },
];

const readTool: LocalTool = {
  def: { name: 'code_read_file', description: 'read', inputSchema: { type: 'object' } },
  readOnly: true,
  async execute(input) {
    return textResult(`contents of ${String(input.path)}`);
  },
};
const pushes: Record<string, unknown>[] = [];
const pushTool: LocalTool = {
  def: { name: 'code_git_push', description: 'push', inputSchema: { type: 'object' } },
  async execute(input) {
    pushes.push(input);
    return textResult('pushed');
  },
};

function context(extra: Partial<LocalToolContext>): LocalToolContext {
  return {
    subject: 'u',
    chatId: 'c',
    cipher: testCipher,
    spaceId: 'p',
    readOnly: false,
    ...extra,
  };
}

describe('code_delegate', () => {
  it('runs the helper bot to its report and records the run around it', async () => {
    const llm = llmOf(
      provider([
        {
          content: [
            { type: 'text', text: 'Reading first.' },
            { type: 'tool_use', id: 'u1', name: 'code_read_file', input: { path: 'a.ts' } },
          ],
          stopReason: 'tool_use',
          usage: { inputTokens: 10, outputTokens: 5 },
        },
        {
          content: [{ type: 'text', text: 'a.ts exports one function; nothing to change.' }],
          stopReason: 'end_turn',
          usage: { inputTokens: 12, outputTokens: 6 },
        },
      ])
    );
    const calls: string[] = [];
    const recorder: SubagentRecorder = {
      start: jest.fn(async (input) => {
        calls.push(
          `start:${input.toolUseId}:${input.readOnly}:${input.maxSteps}:${input.model?.model}`
        );
        return 'run-1';
      }),
      progress: jest.fn(async (runId, state) => {
        calls.push(
          `progress:${runId}:${state.steps}:${state.toolCalls}:${state.lastTool}:${state.transcript?.length}`
        );
      }),
      finish: jest.fn(async (runId, outcome) => {
        calls.push(
          `finish:${runId}:${outcome.status}:${outcome.steps}:${outcome.transcript.length}`
        );
      }),
    };
    const tool = codeDelegateTool([readTool, pushTool]);
    const result = await tool.execute(
      { task: 'Look at a.ts', readOnly: true, maxSteps: 5 },
      context({ llm, toolUseId: 'd1', subagents: recorder })
    );
    expect(result.isError).toBe(false);
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('Helper bot done — 2 model calls, 1 tool call (code_read_file×1)');
    expect(text).toContain('a.ts exports one function');
    // The sub-agent's own reads never appear in what the chat receives.
    expect(text).not.toContain('contents of a.ts');
    expect(calls).toEqual([
      // The run records the model it ran on — the turn's own, nothing picked.
      'start:d1:true:5:claude-x',
      // Followed as it goes: the reply with its call, then the call's result.
      'progress:run-1:1:1:code_read_file:2',
      'progress:run-1:1:1:code_read_file:3',
      'progress:run-1:2:1:null:4',
      // user task, assistant, results, assistant
      'finish:run-1:completed:2:4',
    ]);
  });

  it('runs on the model the orchestrator picks, and records it on the run and in the ledger', async () => {
    const turnProvider = provider([done('from the turn model')]);
    const fastProvider = provider([done('from the fast model')]);
    const resolve = jest.fn(async () => ok(llmOf(fastProvider, 'model-2', 'claude-fast')));
    const recorded: (LlmCallModel | null | undefined)[] = [];
    const started: (LlmCallModel | null)[] = [];
    const recorder: SubagentRecorder = {
      start: jest.fn(async (input) => {
        started.push(input.model);
        return 'run-1';
      }),
      progress: jest.fn(async () => {}),
      finish: jest.fn(async () => {}),
    };
    const tool = codeDelegateTool([readTool], { models: ROSTER, resolve });
    const result = await tool.execute(
      { task: 'Find every caller of foo', model: 'fast' },
      context({
        llm: llmOf(turnProvider),
        toolUseId: 'd2',
        subagents: recorder,
        recordUsage: async (_usage, model) => {
          recorded.push(model);
        },
      })
    );
    expect(result.isError).toBe(false);
    expect(result.content[0]?.text).toContain('from the fast model');
    // Resolved by the chosen config's id, with its own key and settings.
    expect(resolve).toHaveBeenCalledWith('model-2');
    const fast = { provider: 'anthropic', model: 'claude-fast', llmModelId: 'model-2' };
    expect(started).toEqual([fast]);
    expect(recorded).toEqual([fast]);
  });

  it('uses the turn model without resolving again when that is what was picked', async () => {
    const turnProvider = provider([done('same model')]);
    const resolve = jest.fn();
    const tool = codeDelegateTool([], { models: ROSTER, resolve });
    const result = await tool.execute(
      { task: 'do it', model: 'Best' },
      context({ llm: llmOf(turnProvider) })
    );
    expect(result.isError).toBe(false);
    expect(result.content[0]?.text).toContain('same model');
    expect(resolve).not.toHaveBeenCalled();
  });

  it('refuses a model that is not offered, naming the roster, before spending anything', async () => {
    const turnProvider = jest.fn();
    const tool = codeDelegateTool([], { models: ROSTER });
    const result = await tool.execute(
      { task: 'do it', model: 'gpt-imaginary' },
      context({ llm: llmOf({ complete: turnProvider }) })
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('No model called "gpt-imaginary"');
    expect(result.content[0]?.text).toContain('"Best", "Fast"');
    expect(turnProvider).not.toHaveBeenCalled();
  });

  it('refuses a pick that no longer resolves rather than quietly running on the default', async () => {
    // resolveAgentLlm falls back to the org default for a config that is
    // gone or disabled; the orchestrator asked for something else.
    const fallback = provider([done('default answered')]);
    const resolve = jest.fn(async () => ok(llmOf(fallback, 'model-1')));
    const tool = codeDelegateTool([], { models: ROSTER, resolve });
    const result = await tool.execute(
      { task: 'do it', model: 'Fast' },
      context({ llm: llmOf(provider([done('turn answered')])) })
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('"Fast" cannot be used right now');

    const broken = jest.fn(async () => err('CONFIG_ERROR' as const, { message: 'no key' }));
    const failing = codeDelegateTool([], { models: ROSTER, resolve: broken });
    const outcome = await failing.execute(
      { task: 'do it', model: 'Fast' },
      context({ llm: llmOf(provider([done('turn answered')])) })
    );
    expect(outcome.isError).toBe(true);
    expect(outcome.content[0]?.text).toContain('its configuration is incomplete');
  });

  it('offers the model argument and the roster only when there is a roster', () => {
    const bare = codeDelegateTool([]);
    expect(bare.def.inputSchema.properties).not.toHaveProperty('model');
    expect(bare.def.description).not.toContain('Available:');
    const offered = codeDelegateTool([], { models: ROSTER });
    expect(offered.def.inputSchema.properties).toHaveProperty('model');
    expect(offered.def.description).toContain('"Best" (anthropic claude-x, the org default)');
    expect(offered.def.description).toContain('"Fast" (anthropic claude-fast)');
  });

  it('matches a pick by id, label or model name, never loosely', () => {
    expect(matchSubagentModel(ROSTER, 'model-2')?.label).toBe('Fast');
    expect(matchSubagentModel(ROSTER, 'FAST')?.id).toBe('model-2');
    expect(matchSubagentModel(ROSTER, 'claude-fast')?.id).toBe('model-2');
    expect(matchSubagentModel(ROSTER, 'fas')).toBeNull();
    expect(matchSubagentModel(ROSTER, '')).toBeNull();
  });

  it('declares its own timeout, well past the helper bot wall clock', () => {
    // The orchestrator races this whole call against a per-tool timeout
    // (turn-runner.ts); code_delegate's own loop can legitimately run for
    // DELEGATE_WALL_CLOCK_MS, so the race must not fire before then.
    const tool = codeDelegateTool([]);
    expect(tool.timeoutMs).toBeGreaterThan(DELEGATE_WALL_CLOCK_MS);
    expect(tool.timeoutMs).toBe(DELEGATE_TOOL_TIMEOUT_MS);
  });

  it('retries a transient model-call error rather than failing the run', async () => {
    jest.useFakeTimers();
    try {
      let attempts = 0;
      const flaky: LlmProvider = {
        async complete() {
          attempts += 1;
          if (attempts === 1) return err('network' as const, { message: 'boom' });
          return ok({
            content: [{ type: 'text', text: 'All good in the end.' }],
            stopReason: 'end_turn',
            usage: { inputTokens: 1, outputTokens: 1 },
          });
        },
      };
      const tool = codeDelegateTool([]);
      const promise = tool.execute({ task: 'do it' }, context({ llm: llmOf(flaky) }));
      // Let the retry's backoff delay elapse without waiting on real time.
      await jest.advanceTimersByTimeAsync(10_000);
      const result = await promise;
      expect(attempts).toBe(2);
      expect(result.isError).toBe(false);
      expect(result.content[0]?.text).toContain('All good in the end.');
    } finally {
      jest.useRealTimers();
    }
  });

  it('gives an auto-mode helper bot four hours and a step budget to use them', () => {
    expect(DELEGATE_AUTO_WALL_CLOCK_MS).toBe(4 * 60 * 60_000);
    const auto = codeDelegateTool([], { auto: true });
    const plain = codeDelegateTool([]);
    // The orchestrator's race must not fire on a sub-agent still inside its own clock.
    expect(auto.timeoutMs).toBe(DELEGATE_AUTO_TOOL_TIMEOUT_MS);
    expect(auto.timeoutMs).toBeGreaterThan(DELEGATE_AUTO_WALL_CLOCK_MS);
    expect(plain.timeoutMs).toBe(DELEGATE_TOOL_TIMEOUT_MS);
    const stepsOf = (tool: LocalTool) => {
      const props = tool.def.inputSchema.properties as Record<string, { maximum?: number }>;
      return props.maxSteps?.maximum;
    };
    expect(stepsOf(auto)).toBe(DELEGATE_AUTO_MAX_STEPS);
    expect(stepsOf(plain)).toBe(DELEGATE_MAX_STEPS);
    expect(auto.def.description).toContain(`default ${DELEGATE_AUTO_DEFAULT_STEPS}`);
    expect(plain.def.description).toContain(`default ${DELEGATE_DEFAULT_STEPS}`);
  });

  it('runs an auto-mode helper bot past the ordinary 45 minutes, and stops an ordinary one there', async () => {
    jest.useFakeTimers();
    try {
      const slowTool: LocalTool = {
        def: { name: 'code_slow', description: 'slow', inputSchema: { type: 'object' } },
        readOnly: true,
        async execute() {
          await new Promise((resolve) => setTimeout(resolve, 50 * 60_000));
          return textResult('ok');
        },
      };
      const step: LlmResponse = {
        content: [{ type: 'tool_use', id: 'u', name: 'code_slow', input: {} }],
        stopReason: 'tool_use',
        usage: { inputTokens: 1, outputTokens: 1 },
      };
      const run = async (auto: boolean) => {
        let calls = 0;
        const llm = llmOf({
          async complete() {
            calls += 1;
            return ok(calls === 1 || calls === 2 ? step : done('finished'));
          },
        });
        const promise = codeDelegateTool([slowTool], auto ? { auto: true } : {}).execute(
          { task: 'long job' },
          context({ llm })
        );
        await jest.advanceTimersByTimeAsync(3 * 60 * 60_000);
        return (await promise).content[0]?.text ?? '';
      };
      expect(await run(false)).toContain('stopped: out of time');
      expect(await run(true)).toContain('Helper bot done');
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps retrying a rate limit with a growing wait, then says why and how often it tried', async () => {
    jest.useFakeTimers();
    try {
      let attempts = 0;
      const limited: LlmProvider = {
        async complete() {
          attempts += 1;
          return err('rate_limit' as const, { message: 'slow down, 429' });
        },
      };
      const tool = codeDelegateTool([]);
      const promise = tool.execute({ task: 'do it' }, context({ llm: llmOf(limited) }));
      await jest.advanceTimersByTimeAsync(5 * 60_000);
      const result = await promise;
      expect(attempts).toBe(5);
      expect(result.isError).toBe(true);
      const text = result.content[0]?.text ?? '';
      expect(text).toContain('rate-limiting');
      expect(text).toContain('after 5 attempts');
      expect(text).toContain('slow down, 429');
    } finally {
      jest.useRealTimers();
    }
  });

  it('backs off exponentially, longer for a busy provider, and never past the cap', () => {
    expect(retryDelayMs('network', 1)).toBeLessThanOrEqual(2_200);
    expect(retryDelayMs('network', 3)).toBeGreaterThanOrEqual(7_200);
    expect(retryDelayMs('rate_limit', 1)).toBeGreaterThan(retryDelayMs('network', 1));
    expect(retryDelayMs('overloaded', 10)).toBeLessThanOrEqual(33_000);
  });

  it('hands a tool that throws back to the model as an error and still closes the run', async () => {
    const boom: LocalTool = {
      def: { name: 'code_boom', description: 'throws', inputSchema: { type: 'object' } },
      async execute() {
        throw new Error('disk on fire');
      },
    };
    const replies: LlmResponse[] = [
      {
        content: [{ type: 'tool_use', id: 'u1', name: 'code_boom', input: {} }],
        stopReason: 'tool_use',
        usage: { inputTokens: 1, outputTokens: 1 },
      },
      done('The tool failed, so I stopped.'),
    ];
    const seen: string[] = [];
    let call = 0;
    const llm = llmOf({
      async complete(request) {
        if (call === 1) {
          const last = request.messages[request.messages.length - 1];
          for (const block of last?.content ?? []) {
            if (block.type === 'tool_result') seen.push(block.content);
          }
        }
        return ok(replies[call++]);
      },
    });
    const finished: { status: string }[] = [];
    const result = await codeDelegateTool([boom]).execute(
      { task: 'do it' },
      context({
        llm,
        toolUseId: 'call-1',
        subagents: {
          start: async () => 'run-1',
          progress: async () => {},
          finish: async (_id, outcome) => {
            finished.push(outcome);
          },
        },
      })
    );
    expect(result.isError).toBe(false);
    expect(seen.join('\n')).toContain('disk on fire');
    expect(finished).toHaveLength(1);
    expect(finished[0]?.status).toBe('completed');
  });

  it('does not retry an error that describes the request, not the moment', async () => {
    let attempts = 0;
    const badKey: LlmProvider = {
      async complete() {
        attempts += 1;
        return err('auth' as const, { message: 'bad key' });
      },
    };
    const tool = codeDelegateTool([]);
    const result = await tool.execute({ task: 'do it' }, context({ llm: llmOf(badKey) }));
    expect(attempts).toBe(1);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/rejected/);
  });

  it('runs without a recorder, and lets the helper bot push its own work', async () => {
    pushes.length = 0;
    const llm = llmOf(
      provider([
        {
          content: [{ type: 'tool_use', id: 'u1', name: 'code_git_push', input: {} }],
          stopReason: 'tool_use',
          usage: { inputTokens: 1, outputTokens: 1 },
        },
        {
          content: [{ type: 'text', text: 'Committed and pushed.' }],
          stopReason: 'end_turn',
          usage: { inputTokens: 1, outputTokens: 1 },
        },
      ])
    );
    const tool = codeDelegateTool([readTool, pushTool]);
    const result = await tool.execute({ task: 'push it' }, context({ llm, toolUseId: 'd2' }));
    expect(result.isError).toBe(false);
    expect(result.content[0]?.text).toContain('Committed and pushed.');
    expect(pushes).toEqual([{}]);
  });

  it('refuses a helper bot a forced push, and a read-only one any push', async () => {
    pushes.length = 0;
    const forced = await subagentPushTool(pushTool).execute({ forceWithLease: true }, context({}));
    expect(forced.isError).toBe(true);
    expect(forced.content[0]?.text).toMatch(/does not replace a remote branch/);
    expect(pushes).toEqual([]);

    const llm = llmOf(
      provider([
        {
          content: [{ type: 'tool_use', id: 'u1', name: 'code_git_push', input: {} }],
          stopReason: 'tool_use',
          usage: { inputTokens: 1, outputTokens: 1 },
        },
        {
          content: [{ type: 'text', text: 'Nothing to push with.' }],
          stopReason: 'end_turn',
          usage: { inputTokens: 1, outputTokens: 1 },
        },
      ])
    );
    const tool = codeDelegateTool([readTool, pushTool]);
    await tool.execute({ task: 'look', readOnly: true }, context({ llm, toolUseId: 'd3' }));
    expect(pushes).toEqual([]);
  });

  describe('a worktree of its own', () => {
    const edits: string[] = [];
    const editIn = (where: string): LocalTool => ({
      def: { name: 'code_edit_file', description: 'edit', inputSchema: { type: 'object' } },
      async execute() {
        edits.push(where);
        return textResult('edited');
      },
    });
    const editThenReport = () =>
      llmOf(
        provider([
          {
            content: [{ type: 'tool_use', id: 'u1', name: 'code_edit_file', input: {} }],
            stopReason: 'tool_use',
            usage: { inputTokens: 1, outputTokens: 1 },
          },
          done('Changed a.ts.'),
        ])
      );
    function fakeCheckout() {
      const opened: string[] = [];
      const closed: string[] = [];
      const open: OpenSubagentCheckout = async (_context, key) => {
        opened.push(key);
        return {
          ok: true,
          checkout: {
            tools: [editIn('its own worktree')],
            branch: 'renkei/abc-sub-d5',
            from: 'renkei/abc',
            async close() {
              closed.push(key);
              return 'Merge renkei/abc-sub-d5.';
            },
          },
        };
      };
      return { open, opened, closed };
    }

    it('is where a helper bot that changes things works, and is put away with its branch named', async () => {
      edits.length = 0;
      const { open, opened, closed } = fakeCheckout();
      let system = '';
      const llm = editThenReport();
      const complete = llm.provider.complete.bind(llm.provider);
      llm.provider.complete = async (request) => {
        system = String(request.system);
        return complete(request);
      };
      const tool = codeDelegateTool([editIn('the chat’s checkout')], { checkout: open });
      const result = await tool.execute({ task: 'change a.ts' }, context({ llm, toolUseId: 'd5' }));
      expect(edits).toEqual(['its own worktree']);
      expect(opened).toEqual(['d5']);
      expect(closed).toEqual(['d5']);
      expect(system).toContain('renkei/abc-sub-d5');
      expect(system).toContain('a git worktree of your own');
      const text = result.content.map((block) => block.text).join('\n');
      expect(text).toContain('Changed a.ts.');
      expect(text).toContain('Merge renkei/abc-sub-d5.');
    });

    it('is not made for a read-only helper bot, nor for one asked to work in place', async () => {
      edits.length = 0;
      const { open, opened } = fakeCheckout();
      const tool = codeDelegateTool([readTool, editIn('the chat’s checkout')], { checkout: open });
      await tool.execute(
        { task: 'look', readOnly: true },
        context({ llm: llmOf(provider([done('Looked.')])), toolUseId: 'd6' })
      );
      await tool.execute(
        { task: 'change a.ts', inPlace: true },
        context({ llm: editThenReport(), toolUseId: 'd7' })
      );
      expect(opened).toEqual([]);
      expect(edits).toEqual(['the chat’s checkout']);
    });

    it('falls back to the chat’s checkout, saying why, when one cannot be made', async () => {
      edits.length = 0;
      const tool = codeDelegateTool([editIn('the chat’s checkout')], {
        checkout: async () => ({
          ok: false,
          reason: 'this checkout is not on a branch right now.',
        }),
      });
      const result = await tool.execute(
        { task: 'change a.ts' },
        context({ llm: editThenReport(), toolUseId: 'd8' })
      );
      expect(edits).toEqual(['the chat’s checkout']);
      expect(result.content.map((block) => block.text).join('\n')).toContain(
        'a worktree of its own could not be made — this checkout is not on a branch right now.'
      );
    });

    it('names a branch beside the chat’s, from the delegation’s id', () => {
      expect(subagentBranchName('renkei/abc123', 'toolu_01AbCdEfGh')).toBe(
        'renkei/abc123-sub-abcdefgh'
      );
      expect(subagentBranchName('feature/x', '')).toBe('feature/x-sub-agent');
    });
  });

  it('stops before its next model call once it was asked to, and its run ends interrupted with who asked', async () => {
    let modelCalls = 0;
    const llm = llmOf({
      async complete() {
        modelCalls += 1;
        return ok({
          content: [{ type: 'tool_use', id: `u${modelCalls}`, name: 'code_read_file', input: {} }],
          stopReason: 'tool_use',
          usage: { inputTokens: 1, outputTokens: 1 },
        });
      },
    });
    const finished: { status: string; error: string | null }[] = [];
    const recorder: SubagentRecorder = {
      start: async () => 'run-1',
      progress: async () => {},
      // Asked after its first model call: the second is never made.
      stopped: async () => (modelCalls >= 1 ? 'stopped by Ann' : null),
      finish: async (_runId, outcome) => {
        finished.push({ status: outcome.status, error: outcome.error });
      },
    };
    const result = await codeDelegateTool([readTool]).execute(
      { task: 'read everything', readOnly: true },
      context({ llm, toolUseId: 'd9', subagents: recorder })
    );
    expect(modelCalls).toBe(1);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe('The helper bot was stopped: stopped by Ann.');
    expect(finished).toEqual([{ status: 'interrupted', error: 'stopped by Ann' }]);
  });

  it('touches its run while a step takes long, so it is not taken for one whose process died', async () => {
    jest.useFakeTimers();
    try {
      let answer: (reply: LlmResponse) => void = () => {};
      const llm = llmOf({
        complete: () =>
          new Promise((resolve) => {
            answer = (reply) => resolve(ok(reply));
          }),
      });
      const beats: number[] = [];
      const recorder: SubagentRecorder = {
        start: async () => 'run-1',
        progress: async (_runId, state) => {
          beats.push(state.usage.inputTokens + state.usage.outputTokens);
        },
        finish: async () => {},
      };
      const running = codeDelegateTool([readTool]).execute(
        { task: 'think for a long while', readOnly: true },
        context({ llm, toolUseId: 'd10', subagents: recorder })
      );
      await jest.advanceTimersByTimeAsync(SUBAGENT_HEARTBEAT_MS * 3);
      // Three heartbeats, none adding tokens.
      expect(beats).toEqual([0, 0, 0]);
      answer(done('Done thinking.'));
      await running;
      const afterEnd = beats.length;
      await jest.advanceTimersByTimeAsync(SUBAGENT_HEARTBEAT_MS * 3);
      expect(beats.length).toBe(afterEnd);
    } finally {
      jest.useRealTimers();
    }
  });

  it('is a tool whose calls in one reply run side by side', () => {
    expect(codeDelegateTool([readTool]).concurrent).toBe(true);
  });

  it('tells the helper bot to commit and push as it goes', async () => {
    let system = '';
    const llm = llmOf({
      async complete(request) {
        system =
          typeof request.system === 'string' ? request.system : JSON.stringify(request.system);
        return ok({
          content: [{ type: 'text', text: 'Done.' }],
          stopReason: 'end_turn',
          usage: { inputTokens: 1, outputTokens: 1 },
        });
      },
    } as LlmProvider);
    await codeDelegateTool([readTool, pushTool]).execute(
      { task: 'do it' },
      context({ llm, toolUseId: 'd4' })
    );
    expect(system).toContain('code_git_commit');
    expect(system).toContain('code_git_push');
    expect(system).toContain('whatever was never pushed is lost');
  });
});
