/**
 * The sub-agent modal's behaviour, as a person meets it: the run read and
 * followed while it works, and Stop on one still working.
 */

import type { SubagentRunView } from '@/lib/chat/subagent-runs';
import {
  canStop,
  cardTurns,
  initialSubagentModal,
  keepsAsking,
  showsStop,
  statusWord,
  stopLabel,
  subagentModalReducer,
  turnPage,
  turnsOf,
  type SubagentModalAction,
  type TranscriptTurn,
  type TurnPage,
} from './subagent-modal.model';

const run = (status: SubagentRunView['status']): SubagentRunView => ({
  id: 'r1',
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

  const said = (text: string): TranscriptTurn => ({ text, steps: [], durationMs: null });
  const did = (text: string): TranscriptTurn => ({ ...said(text), steps: [{ kind: 'redacted' }] });

  const numbers = (page: TurnPage) => page.turns.map((shown) => shown.number);
  const calls = (count: number) => Array.from({ length: count }, (_, i) => did(`call ${i + 1}`));

  it('a card that shows the report does not list the call that only said it', () => {
    const turns = [did('Looking.'), said('Two issues.')];
    expect(cardTurns(turns, true)).toEqual([turns[0]]);
    expect(cardTurns(turns, false)).toEqual(turns);
  });

  it('opens on the latest calls, newest on top, each under its own number', () => {
    const page = turnPage(calls(12), null);
    expect(numbers(page)).toEqual([12, 11, 10, 9, 8]);
    expect(page.turns[0]?.turn.text).toBe('call 12');
    expect(page.range).toBe('Model calls 12–8 of 12');
    expect(page.newer).toBeUndefined();
  });

  it('Older walks back to the first call and Newer returns to the latest', () => {
    const turns = calls(12);
    const second = turnPage(turns, turnPage(turns, null).older ?? null);
    expect(numbers(second)).toEqual([7, 6, 5, 4, 3]);
    const last = turnPage(turns, second.older ?? null);
    expect(numbers(last)).toEqual([2, 1]);
    expect(last.older).toBeUndefined();
    expect(last.newer).toBe(7);
    // Back on the latest page, it follows the run again.
    expect(second.newer).toBeNull();
  });

  it('new calls join the latest page; a page further back stays as it was', () => {
    expect(numbers(turnPage(calls(13), null))[0]).toBe(13);
    expect(numbers(turnPage(calls(13), 7))).toEqual([7, 6, 5, 4, 3]);
    // One more page now lies between.
    expect(turnPage(calls(13), 7).newer).toBe(12);
  });

  it('a run one page holds has no pages to turn, nor has an empty one', () => {
    expect(turnPage(calls(5), null)).toMatchObject({
      range: null,
      newer: undefined,
      older: undefined,
    });
    expect(turnPage([], null).turns).toEqual([]);
  });
});
