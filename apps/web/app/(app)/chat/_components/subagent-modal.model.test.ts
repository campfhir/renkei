/**
 * The sub-agent modal's behaviour, as a person meets it: the run read and
 * followed while it works, and Stop on one still working.
 */

import type { WorkStep } from '@/lib/chat/segment';
import type { SubagentRunView } from '@/lib/chat/subagent-runs';
import {
  canStop,
  chatEnd,
  initialSubagentModal,
  keepsAsking,
  latestFirst,
  pageSize,
  sameTurn,
  showsStop,
  statusWord,
  stopLabel,
  subagentModalReducer,
  toolCallsOf,
  turnsOf,
  type LatestFirst,
  type SubagentModalAction,
  type TranscriptTurn,
} from './subagent-modal.model';

const run = (status: SubagentRunView['status']): SubagentRunView => ({
  id: 'r1',
  isScript: false,
  toolUseId: 'tu1',
  turnId: 't1',
  status,
  task: 'Build the parser',
  instructions: null,
  readOnly: false,
  model: null,
  steps: 2,
  maxSteps: 40,
  toolCalls: 3,
  lastTool: 'code_read_file',
  transcript: [],
  report: null,
  error: null,
  usage: { inputTokens: 10, outputTokens: 5 },
  startedAt: '2026-11-10T10:00:00.000Z',
  updatedAt: '2026-11-10T10:00:05.000Z',
  finishedAt: null,
});

const after = (...actions: SubagentModalAction[]) =>
  actions.reduce(subagentModalReducer, initialSubagentModal);

describe('the helper bot modal', () => {
  it('follows a run that is still working and stops asking once it has ended', () => {
    expect(keepsAsking(after({ type: 'loaded', run: run('running') }))).toBe(true);
    expect(keepsAsking(after({ type: 'loaded', run: run('completed') }))).toBe(false);
  });

  it('waits for a helper bot whose call has not started, and says when a run was never recorded', () => {
    const waiting = after({
      type: 'loadFailed',
      message: 'No such helper bot run',
      notStarted: true,
    });
    expect(waiting.queued).toBe(true);
    expect(waiting.error).toBeNull();
    expect(keepsAsking(waiting)).toBe(true);

    const gone = after({
      type: 'loadFailed',
      message: 'No such helper bot run',
      notStarted: false,
    });
    expect(gone.error).toMatch(/was not recorded/);
    expect(keepsAsking(gone)).toBe(false);
    expect(after({ type: 'loadFailed', message: null, notStarted: false }).error).toBe(
      'The helper bot’s run could not be read.'
    );
  });

  it('offers Stop to the owner while the helper bot works, and to nobody once it has ended', () => {
    const working = after({ type: 'loaded', run: run('running') });
    expect(showsStop(working, true)).toBe(true);
    expect(canStop(working, true)).toBe(true);
    expect(stopLabel(working)).toBe('Stop helper bot');
    expect(stopLabel(working, true)).toBe('Stop');
    // Someone the chat is shared with reads the run; they stop nothing.
    expect(showsStop(working, false)).toBe(false);
    for (const status of ['completed', 'failed', 'interrupted'] as const) {
      expect(showsStop(after({ type: 'loaded', run: run(status) }), true)).toBe(false);
    }
    expect(showsStop(initialSubagentModal, true)).toBe(false);
  });

  it('a pressed Stop waits: it cannot be pressed twice, and the run is followed until it ends', () => {
    const pressed = after({ type: 'loaded', run: run('running') }, { type: 'stopPressed' });
    expect(pressed.stop).toBe('stopping');
    expect(canStop(pressed, true)).toBe(false);
    expect(stopLabel(pressed)).toBe('Stopping…');
    expect(subagentModalReducer(pressed, { type: 'stopPressed' })).toBe(pressed);

    // Asked: the sub-agent stops at its next step, so it still reads working.
    const asked = subagentModalReducer(pressed, { type: 'stopAsked' });
    expect(asked.stop).toBe('asked');
    expect(showsStop(asked, true)).toBe(true);
    expect(canStop(asked, true)).toBe(false);
    expect(keepsAsking(asked)).toBe(true);

    const ended = subagentModalReducer(asked, { type: 'loaded', run: run('interrupted') });
    expect(ended.stop).toBe('idle');
    expect(showsStop(ended, true)).toBe(false);
    expect(statusWord(ended.run!)).toBe('stopped');
  });

  it('a refused Stop keeps the run on screen, says why, and can be pressed again', () => {
    const refused = after(
      { type: 'loaded', run: run('running') },
      { type: 'stopPressed' },
      { type: 'stopRefused', message: 'No such chat' }
    );
    expect(refused.run?.status).toBe('running');
    expect(refused.stopError).toBe('No such chat');
    expect(canStop(refused, true)).toBe(true);
    expect(after({ type: 'stopPressed' }).stop).toBe('idle');
  });
});

describe('the helper bot’s transcript', () => {
  const transcript: SubagentRunView['transcript'] = [
    { role: 'user', blocks: [{ type: 'text', text: 'Build the parser' }] },
    {
      role: 'assistant',
      durationMs: 1200,
      blocks: [
        { type: 'text', text: 'Reading first.' },
        { type: 'tool_use', id: 'u1', name: 'code_read_file', input: { path: 'a.ts' } },
        { type: 'tool_use', id: 'u2', name: 'code_run', input: { command: 'ls' } },
      ],
    },
    {
      role: 'user',
      blocks: [{ type: 'tool_result', toolUseId: 'u1', content: 'contents', isError: false }],
    },
  ];

  it('reads as one turn a model call, each tool call with its result, the one under way without', () => {
    const [turn, ...rest] = turnsOf(transcript);
    expect(rest).toEqual([]);
    expect(turn).toMatchObject({ text: 'Reading first.', durationMs: 1200 });
    expect(turn?.steps).toMatchObject([
      { kind: 'call', block: { id: 'u1' }, result: { content: 'contents' } },
      { kind: 'call', block: { id: 'u2' }, result: null },
    ]);
  });

  it('a card lists the tool calls alone, across the model calls that made them', () => {
    const turns = turnsOf([
      ...transcript,
      {
        role: 'assistant',
        blocks: [{ type: 'tool_use', id: 'u3', name: 'code_run', input: { command: 'pwd' } }],
      },
      { role: 'assistant', blocks: [{ type: 'text', text: 'Done.' }] },
    ]);
    expect(toolCallsOf(turns).map((step) => step.block.id)).toEqual(['u1', 'u2', 'u3']);
  });
});

describe('the run as a chat', () => {
  const call = (id: string, answered: boolean): WorkStep => ({
    kind: 'call',
    block: { type: 'tool_use', id, name: 'code_run', input: {} },
    result: answered ? { type: 'tool_result', toolUseId: id, content: 'ok' } : null,
  });
  const turn = (text: string, ...steps: WorkStep[]): TranscriptTurn => ({
    text,
    steps,
    durationMs: 10,
  });

  it('says the bot is thinking while it works on no tool call', () => {
    expect(chatEnd([], true).thinking).toBe(true);
    expect(chatEnd([turn('Looking.', call('a', false))], true).thinking).toBe(false);
    expect(chatEnd([turn('Looking.', call('a', true))], true).thinking).toBe(true);
    expect(chatEnd([turn('Looking.', call('a', true))], false).thinking).toBe(false);
  });

  it('a run that ended on its reply has said its report; one cut off on a call has not', () => {
    expect(chatEnd([turn('Two issues.')], false).replied).toBe(true);
    expect(chatEnd([turn('Looking.', call('a', false))], false).replied).toBe(false);
    expect(chatEnd([], false).replied).toBe(false);
  });

  it('a turn is drawn again only when a call of it was answered or it grew', () => {
    const before = turn('Looking.', call('a', true), call('b', false));
    expect(sameTurn(before, turn('Looking.', call('a', true), call('b', false)))).toBe(true);
    expect(sameTurn(before, turn('Looking.', call('a', true), call('b', true)))).toBe(false);
    expect(sameTurn(before, turn('Looking.', call('a', true)))).toBe(false);
    expect(sameTurn(before, turn('Found.', call('a', true), call('b', false)))).toBe(false);
  });
});

describe('a helper bot’s calls, latest first', () => {
  const calls = (count: number) => Array.from({ length: count }, (_, i) => `call ${i + 1}`);
  const numbers = (page: LatestFirst<string>) =>
    page.shown.map((call) => Number(call.replace('call ', '')));

  it('a page is what fits the window: more on a tall one, never fewer than three', () => {
    expect(pageSize(900)).toBe(6);
    expect(pageSize(700)).toBe(5);
    expect(pageSize(320)).toBe(3);
    expect(pageSize(3000)).toBe(10);
  });

  it('opens on the latest page, newest on top', () => {
    const page = latestFirst(calls(12), null, 5);
    expect(numbers(page)).toEqual([12, 11, 10, 9, 8]);
    expect(page.range).toBe('12–8 of 12');
    expect(page.newer).toBeUndefined();
  });

  it('Older turns a page at a time to the first call, and Newer turns back', () => {
    const second = latestFirst(calls(12), latestFirst(calls(12), null, 5).older ?? null, 5);
    expect(numbers(second)).toEqual([7, 6, 5, 4, 3]);
    const last = latestFirst(calls(12), second.older ?? null, 5);
    expect(numbers(last)).toEqual([2, 1]);
    expect(last.older).toBeUndefined();
    expect(last.newer).toBe(7);
    // Back on the latest page, it follows the run again.
    expect(second.newer).toBeNull();
  });

  it('new calls join the latest page; a page further back stays as it was', () => {
    expect(numbers(latestFirst(calls(13), null, 5))[0]).toBe(13);
    expect(numbers(latestFirst(calls(13), 7, 5))).toEqual([7, 6, 5, 4, 3]);
  });

  it('what one page holds has nothing to turn, nor has an empty list', () => {
    expect(latestFirst(calls(5), null, 5)).toMatchObject({
      range: null,
      newer: undefined,
      older: undefined,
    });
    expect(latestFirst([], null, 5).shown).toEqual([]);
  });
});
