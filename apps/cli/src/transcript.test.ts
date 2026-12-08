/**
 * What the terminal prints of a turn, whichever way the server sends it:
 * live deltas, whole snapshots, or one after the other.
 */

import { Transcript, toolSummary, type Printed } from './transcript';

const text = (items: Printed[]) =>
  items.map((item) => (item.kind === 'text' ? item.text : `[${item.kind}]`)).join('');

const assistant = (blocks: unknown[], status = 'complete') => ({
  id: 'a1',
  kind: 'assistant',
  status,
  blocks,
});
const snapshot = (messages: unknown[], turn: Record<string, unknown> = { status: 'running' }) => ({
  type: 'snapshot',
  turn,
  messages,
});

describe('a turn in the terminal', () => {
  it('prints the model’s words as they stream', () => {
    const turn = new Transcript();
    turn.take({ type: 'message_start', messageId: 'a1', kind: 'assistant' });
    expect(text(turn.take({ type: 'text_delta', messageId: 'a1', index: 0, text: 'Hel' }))).toBe(
      'Hel'
    );
    expect(text(turn.take({ type: 'text_delta', messageId: 'a1', index: 0, text: 'lo' }))).toBe(
      'lo'
    );
  });

  it('names a tool call once its input is whole, and its result after', () => {
    const turn = new Transcript();
    const use = { type: 'tool_use', id: 't1', name: 'code_run', input: { command: 'pnpm test' } };
    expect(
      turn.take({ type: 'block_start', messageId: 'a1', index: 1, block: { ...use, input: {} } })
    ).toEqual([]);
    expect(turn.take({ type: 'block_stop', messageId: 'a1', index: 1, block: use })).toEqual([
      { kind: 'tool', name: 'code_run', summary: 'pnpm test' },
    ]);
    turn.take({ type: 'message_start', messageId: 'r1', kind: 'tool_results' });
    expect(
      turn.take({
        type: 'block_start',
        messageId: 'r1',
        index: 0,
        block: {
          type: 'tool_result',
          toolUseId: 't1',
          content: 'exit 1 (2.0s)\n--- stdout ---',
          isError: true,
        },
      })
    ).toEqual([{ kind: 'result', summary: 'exit 1 (2.0s)', failed: true }]);
  });

  it('prints from snapshots only what is new each time', () => {
    const turn = new Transcript();
    expect(
      text(turn.take(snapshot([assistant([{ type: 'text', text: 'Read' }], 'streaming')])))
    ).toBe('Read');
    expect(
      text(
        turn.take(snapshot([assistant([{ type: 'text', text: 'Reading the file.' }], 'streaming')]))
      )
    ).toBe('ing the file.');
    expect(turn.take(snapshot([assistant([{ type: 'text', text: 'Reading the file.' }])]))).toEqual(
      []
    );
  });

  it('does not repeat in a snapshot what the live stream already printed', () => {
    const turn = new Transcript();
    turn.take({ type: 'text_delta', messageId: 'a1', index: 0, text: 'Done' });
    const use = { type: 'tool_use', id: 't1', name: 'code_ls', input: {} };
    turn.take({ type: 'block_stop', messageId: 'a1', index: 1, block: use });
    // The line dropped and came back on another replica.
    expect(text(turn.take(snapshot([assistant([{ type: 'text', text: 'Done.' }, use])])))).toBe(
      '.'
    );
  });

  it('holds a tool call back while a snapshot shows it still being written', () => {
    const turn = new Transcript();
    const use = { type: 'tool_use', id: 't1', name: 'code_write_file', input: { path: 'a.ts' } };
    expect(turn.take(snapshot([assistant([use], 'streaming')]))).toEqual([]);
    expect(turn.take(snapshot([assistant([use])]))).toEqual([
      { kind: 'tool', name: 'code_write_file', summary: 'a.ts' },
    ]);
  });

  it('echoes neither the person’s prompt nor the app’s notes to the model', () => {
    const turn = new Transcript();
    expect(
      turn.take(
        snapshot([
          { id: 'u1', kind: 'prompt', status: 'complete', blocks: [{ type: 'text', text: 'hi' }] },
        ])
      )
    ).toEqual([]);
    turn.take({ type: 'message_start', messageId: 'n1', kind: 'nudge' });
    expect(
      turn.take({
        type: 'block_start',
        messageId: 'n1',
        index: 0,
        block: { type: 'text', text: 'keep going' },
      })
    ).toEqual([]);
  });

  it('asks once for a permission, however it hears of it', () => {
    const turn = new Transcript();
    const permission = { toolUseId: 't1', messageId: 'a1', name: 'code_run', locked: true };
    expect(turn.take({ type: 'tool_permission_request', turnId: 'x', permission })).toEqual([
      { kind: 'ask', ask: { toolUseId: 't1', name: 'code_run', locked: true } },
    ]);
    expect(turn.take(snapshot([], { status: 'running', pendingPermission: permission }))).toEqual(
      []
    );
  });

  it('ends once, with how the turn ended', () => {
    const turn = new Transcript();
    expect(
      turn.take({ type: 'turn_end', turnId: 'x', status: 'failed', error: 'no model' })
    ).toEqual([{ kind: 'end', status: 'failed', error: 'no model' }]);
    expect(turn.take(snapshot([], { status: 'failed', error: 'no model' }))).toEqual([]);
    expect(new Transcript().take(snapshot([], { status: 'completed', error: null }))).toEqual([
      { kind: 'end', status: 'completed', error: null },
    ]);
  });

  it('sums a call up by its command, its path, or its input', () => {
    expect(toolSummary({ command: 'pnpm test\n&& pnpm lint' })).toBe('pnpm test');
    expect(toolSummary({ path: 'src/a.ts', content: 'x' })).toBe('src/a.ts');
    expect(toolSummary({ log: 5 })).toBe('{"log":5}');
    expect(toolSummary({})).toBe('');
  });
});
