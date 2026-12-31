/**
 * How a chat thread reads (message-list.model.ts): which rows make a
 * turn, what each tool call says in which state, what a run of work folds
 * into, what the sub-agent, milestone and permission cards show, and what
 * a reply's Copy offers. The thread's specs (chat-copy, host-tool-cards,
 * chat-subagent, code-subagent, chat-title, chat-permission) used to press
 * through these in a browser; what Copy puts on the clipboard is
 * lib/chat/copy-text.test.ts's, and what segment() lifts out of a fold is
 * lib/chat/segment.test.ts's.
 */

import type { BackgroundAgentView } from '@/lib/chat/background-view';
import type { SubagentProgress } from '@/lib/chat/stream-events';
import { segment, type Segment, type ToolResult } from '@/lib/chat/segment';
import type { AttachmentView, ChatBlock, ChatMessageView, TurnView } from '@/lib/chat/views';
import {
  askedCall,
  callLine,
  callSubject,
  cardState,
  compactionView,
  copyMenu,
  copyReducer,
  foldCallState,
  groupTurns,
  initialCopyState,
  initialPermissionCardState,
  inlineArtifacts,
  isAtBottom,
  jumpAnchor,
  jumpLabel,
  jumpOffer,
  listenState,
  milestoneCardView,
  openCallsOfLatestRow,
  permissionButtons,
  permissionCardReducer,
  permissionCardText,
  placedArtifacts,
  replyCopies,
  replyEndNote,
  replyTextCount,
  resultRowsById,
  resultsById,
  showsReplyActions,
  progressOf,
  subagentCardView,
  subagentsShown,
  toolIconFor,
  toolLabel,
  turnErrorLine,
  wakeNoteView,
  THINKING_WORDS,
  thinkingWord,
  workFoldView,
  type Call,
  type CopyState,
  type PermissionCardState,
} from './message-list.model';

function row(
  id: string,
  kind: ChatMessageView['kind'],
  blocks: ChatBlock[],
  extra: Partial<ChatMessageView> = {}
): ChatMessageView {
  return {
    id,
    turnId: 't1',
    seq: 1,
    role: kind === 'prompt' ? 'user' : kind === 'tool_results' ? 'user' : 'assistant',
    kind,
    status: 'complete',
    blocks,
    llmModelId: null,
    provider: null,
    model: null,
    stopReason: null,
    usage: null,
    error: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    attachments: [],
    ...extra,
  };
}

const text = (value: string): ChatBlock => ({ type: 'text', text: value });
const use = (id: string, name: string, input: unknown = {}): ChatBlock => ({
  type: 'tool_use',
  id,
  name,
  input,
});
const answer = (
  toolUseId: string,
  content: string,
  extra: Partial<ToolResult> = {}
): ToolResult => ({
  type: 'tool_result',
  toolUseId,
  content,
  ...extra,
});

function call(
  id: string,
  name: string,
  input: unknown = {},
  result: Partial<ToolResult> | null = null
): Call {
  return {
    kind: 'call',
    block: { type: 'tool_use', id, name, input },
    result: result ? answer(id, '', result) : null,
  };
}

const quiet = { waitingOn: null, pendingToolCalls: [], live: false };

const TURN: TurnView = {
  id: 't1',
  status: 'running',
  kind: 'reply',
  error: null,
  startedAt: '2026-11-01T00:00:00.000Z',
  finishedAt: null,
};

describe('the thread', () => {
  it('puts a turn’s prompt and its reply rows together, and the next turn apart', () => {
    const turns = groupTurns([
      row('p1', 'prompt', [text('Hi')]),
      row('a1', 'assistant', [text('Hello')]),
      row('p2', 'prompt', [text('Again')], { turnId: 't2' }),
      row('a2', 'assistant', [use('c1', 'jira_search')], { turnId: 't2' }),
      row('r2', 'tool_results', [answer('c1', 'none')], { turnId: 't2' }),
      row('a3', 'assistant', [text('Nothing found.')], { turnId: 't2' }),
    ]);
    expect(turns.map((turn) => turn.key)).toEqual(['t1', 't2']);
    expect(turns[1].prompts.map((message) => message.id)).toEqual(['p2']);
    expect(turns[1].replies.map((message) => message.id)).toEqual(['a2', 'r2', 'a3']);
  });

  it('keeps a row with no turn as a turn of its own', () => {
    const turns = groupTurns([
      row('p1', 'prompt', [text('Hi')], { turnId: null }),
      row('a1', 'assistant', [text('Hello')], { turnId: null }),
    ]);
    expect(turns.map((turn) => turn.key)).toEqual(['p1', 'a1']);
  });

  it('a card decided while others still wait leaves no empty exchange behind it', () => {
    const turns = groupTurns([
      row('p1', 'prompt', [text('Add them all')]),
      row('a1', 'assistant', [use('c1', 'jsm_add_request_participant')]),
      row('d1', 'decision', [text('Added Ann')], { turnId: null }),
      row('d2', 'decision', [text('Added Bo')], { turnId: null }),
      row('d3', 'decision', [text('Added Cy')], { turnId: 't2' }),
      row('a2', 'assistant', [text('All three are on it.')], { turnId: 't2' }),
    ]);
    expect(turns.map((turn) => turn.key)).toEqual(['t1', 't2']);
  });

  it('finds each call’s result, and the row that carried it, by the call’s id', () => {
    const messages = [
      row('a1', 'assistant', [use('c1', 'jira_search')]),
      row('r1', 'tool_results', [answer('c1', 'OPS-1')]),
    ];
    expect(resultsById(messages).get('c1')?.content).toBe('OPS-1');
    expect(resultRowsById(messages).get('c1')).toBe('r1');
  });

  it('follows the stream while the reader is within a thumb of the bottom, and stops past that', () => {
    expect(isAtBottom({ scrollHeight: 2000, scrollTop: 1500, clientHeight: 480 })).toBe(true);
    expect(isAtBottom({ scrollHeight: 2000, scrollTop: 1452, clientHeight: 500 })).toBe(false);
    expect(isAtBottom({ scrollHeight: 400, scrollTop: 0, clientHeight: 400 })).toBe(true);
  });

  it('offers a reader who scrolled up the way to the latest, and to the bot’s new message once it writes', () => {
    const before = [
      row('p1', 'prompt', [text('Ship it.')]),
      row('a1', 'assistant', [text('On it.'), use('t1', 'code_run')]),
    ];
    // At the bottom: nothing to offer.
    expect(jumpOffer(before, null)).toBe('none');
    // They scroll up with one passage written: the way back is to the end.
    const leftAt = replyTextCount(before);
    expect(leftAt).toBe(1);
    expect(jumpOffer(before, leftAt)).toBe('latest');
    expect(jumpAnchor(before, leftAt)).toBeNull();
    expect(jumpLabel('latest')).toBe('Jump to latest');

    // Tool calls, a thought and an empty block are not a message: still the end.
    const working = [
      ...before,
      row('a2', 'assistant', [
        { type: 'thinking', thinking: 'hm' },
        text('  '),
        use('t2', 'code_ls'),
      ]),
    ];
    expect(jumpOffer(working, leftAt)).toBe('latest');

    // The agent writes: the press goes to the top of the first passage they have not seen.
    const written = [
      ...working,
      row('a3', 'assistant', [text('The build is green.')]),
      row('a4', 'assistant', [text('And deployed.')]),
    ];
    expect(jumpOffer(written, leftAt)).toBe('message');
    expect(jumpAnchor(written, leftAt)).toBe(1);
    expect(jumpLabel('message')).toBe('Jump to the new message');
    // Shown it, and still short of the end: the end is what is left to offer.
    expect(jumpOffer(written, replyTextCount(written))).toBe('latest');
  });

  it('says why a turn ended badly under the thread, and nothing while it runs or once it completes', () => {
    const turn = (status: TurnView['status'], error: string | null) => ({ ...TURN, status, error });
    expect(turnErrorLine(null)).toBeNull();
    expect(turnErrorLine(turn('running', 'x'))).toBeNull();
    expect(turnErrorLine(turn('completed', 'x'))).toBeNull();
    expect(turnErrorLine(turn('failed', 'The model is unavailable.'))).toBe(
      'The model is unavailable.'
    );
    expect(turnErrorLine(turn('failed', null))).toBeNull();
  });

  it('counts compaction as it goes, and says what it did once it is done', () => {
    expect(
      compactionView({ status: 'running', foldedSoFar: 3, totalToFold: 12, turnId: 't1' })
    ).toEqual({ label: 'Compacting the conversation… 3 of 12', percent: 25 });
    expect(
      compactionView({ status: 'running', foldedSoFar: 0, totalToFold: 0, turnId: 't1' })
    ).toEqual({
      label: 'Compacting the conversation…',
      percent: null,
    });
    expect(
      compactionView({ status: 'done', foldedSoFar: 1, totalToFold: 1, turnId: 't1' }).label
    ).toBe('Compacted 1 earlier message into a summary.');
    expect(
      compactionView({ status: 'done', foldedSoFar: 0, totalToFold: 0, turnId: 't1' }).label
    ).toBe('Nothing to compact — the conversation is already tight.');
    expect(
      compactionView({ status: 'failed', foldedSoFar: 0, totalToFold: 4, turnId: 't1' }).label
    ).toBe('Compaction failed.');
  });
});

describe('a tool call’s state', () => {
  it('reads as done or failed by its result, whatever else is going on', () => {
    const live = { waitingOn: 'c1', pendingToolCalls: ['c1'], live: true };
    expect(foldCallState(call('c1', 'x', {}, { content: 'ok' }), live)).toBe('done');
    expect(foldCallState(call('c1', 'x', {}, { content: 'no', isError: true }), live)).toBe(
      'failed'
    );
  });

  it('waits on the person while the turn is parked behind it, before it counts as running', () => {
    expect(
      foldCallState(call('c1', 'x'), { waitingOn: 'c1', pendingToolCalls: ['c1'], live: true })
    ).toBe('waiting');
  });

  it('runs at the live end of the reply, or while the stream says so', () => {
    expect(foldCallState(call('c1', 'x'), { ...quiet, live: true })).toBe('pending');
    expect(foldCallState(call('c1', 'x'), { ...quiet, pendingToolCalls: ['c1'] })).toBe('pending');
  });

  it('in a fold, an unanswered call the run moved past reads as called', () => {
    expect(foldCallState(call('c1', 'x'), quiet)).toBe('done');
  });

  it('on a card, an unanswered call nobody is running failed', () => {
    const context = { ...quiet, streaming: false, inFlight: new Set<string>() };
    expect(cardState(call('c1', 'chat_delegate'), context)).toBe('failed');
  });

  it('keeps an earlier helper bot card working while the turn streams, though a snapshot dropped it from the stream’s list', () => {
    const messages = [
      row('a1', 'assistant', [use('d1', 'chat_delegate'), use('d2', 'chat_delegate')]),
    ];
    const inFlight = openCallsOfLatestRow(messages, new Map());
    expect([...inFlight]).toEqual(['d1', 'd2']);
    expect(cardState(call('d1', 'chat_delegate'), { ...quiet, streaming: true, inFlight })).toBe(
      'pending'
    );
    // Once the turn stops streaming, the same unanswered call failed.
    expect(cardState(call('d1', 'chat_delegate'), { ...quiet, streaming: false, inFlight })).toBe(
      'failed'
    );
  });

  it('counts only the latest tool-calling row’s unanswered calls as open', () => {
    const messages = [
      row('a1', 'assistant', [use('c1', 'x'), use('c2', 'x')]),
      row('r1', 'tool_results', [answer('c1', 'ok')]),
      row('a2', 'assistant', [use('c3', 'x'), use('c4', 'x')]),
      row('r2', 'tool_results', [answer('c3', 'ok')]),
    ];
    expect([...openCallsOfLatestRow(messages, resultsById(messages))]).toEqual(['c4']);
  });

  it('finds the call a permission ask is about, for the card to show what it will send', () => {
    const messages = [row('a1', 'assistant', [use('c1', 'chat_memory_remember', { note: 'n' })])];
    expect(askedCall(messages, 'c1')).toMatchObject({ name: 'chat_memory_remember' });
    expect(askedCall(messages, 'nope')).toBeNull();
  });
});

describe('a tool call’s line', () => {
  it('is the tool’s name under way or done, and says failed or waiting before it', () => {
    const label = toolLabel('jira_search_issues');
    expect(callLine('jira_search_issues', 'pending')).toEqual({ kind: 'verb', verb: '', label });
    expect(callLine('jira_search_issues', 'done')).toEqual({ kind: 'verb', verb: '', label });
    expect(callLine('jira_search_issues', 'failed')).toMatchObject({ verb: 'Failed: ' });
    expect(callLine('jira_search_issues', 'waiting')).toMatchObject({
      verb: 'Waiting for permission to call ',
    });
  });

  it('reads a code step that has its own sentence as that sentence, except while it waits', () => {
    expect(callLine('code_clone', 'pending')).toEqual({
      kind: 'sentence',
      text: 'Cloning the repository',
    });
    expect(callLine('code_clone', 'done')).toEqual({
      kind: 'sentence',
      text: 'Cloned the repository',
    });
    expect(callLine('code_clone', 'failed')).toEqual({
      kind: 'sentence',
      text: 'The clone failed',
    });
    expect(callLine('code_clone', 'waiting')).toEqual({
      kind: 'verb',
      verb: 'Waiting for permission to call ',
      label: 'Clone repository',
    });
  });

  it('a tool that acts on something leads with what: the file, the command, the search', () => {
    expect(callLine('code_read_file', 'done', { path: 'lib/config.ts' })).toEqual({
      kind: 'verb',
      verb: 'Read ',
      label: 'lib/config.ts',
      code: true,
    });
    expect(callLine('code_read_file', 'pending', { path: 'lib/config.ts' })).toMatchObject({
      verb: 'Reading ',
      label: 'lib/config.ts',
    });
    expect(callLine('code_run', 'done', { command: 'pnpm test\n  --filter web' })).toMatchObject({
      verb: 'Ran ',
      label: 'pnpm test --filter web',
    });
    expect(callLine('code_grep', 'done', { pattern: 'parseConfig', path: 'lib' })).toMatchObject({
      verb: 'Searched for ',
      label: 'parseConfig in lib',
    });
    expect(callLine('code_move_file', 'done', { from: 'a.ts', to: 'lib/a.ts' })).toMatchObject({
      verb: 'Moved ',
      label: 'a.ts → lib/a.ts',
    });
    // The input has not arrived yet (the call is still streaming): the act, on "a file".
    expect(callLine('code_edit_file', 'pending', {})).toEqual({
      kind: 'sentence',
      text: 'Editing a file',
    });
    expect(callLine('code_write_file', 'done')).toEqual({ kind: 'sentence', text: 'Wrote a file' });
  });

  it('a failed or waiting call keeps the tool’s name, and still says what it was about', () => {
    expect(callLine('code_run', 'failed', { command: 'pnpm build' })).toEqual({
      kind: 'verb',
      verb: 'Failed: ',
      label: 'Run command',
      subject: 'pnpm build',
    });
    expect(callLine('code_delete_file', 'waiting', { path: 'old.ts' })).toEqual({
      kind: 'verb',
      verb: 'Waiting for permission to call ',
      label: 'Delete file',
      subject: 'old.ts',
    });
  });

  it('any other tool carries what its input says it is about after its name', () => {
    expect(
      callLine('jira_search_issues', 'done', { jql: 'project = OPS', maxResults: 20 })
    ).toEqual({
      kind: 'verb',
      verb: '',
      label: toolLabel('jira_search_issues'),
      subject: 'project = OPS',
    });
    expect(callSubject('chat_task_create', { title: 'Write the notes', detail: 'Long…' })).toBe(
      'Write the notes'
    );
    expect(callSubject('space_memory_remember', { note: 'Sprints close on Fridays' })).toBe(
      'Sprints close on Fridays'
    );
    // Nothing telling in the input: the name alone.
    expect(callLine('jira_list_projects', 'done', { maxResults: 20 })).toEqual({
      kind: 'verb',
      verb: '',
      label: toolLabel('jira_list_projects'),
    });
    expect(callSubject('x', null)).toBeNull();
    // A long one is cut to a line.
    const long = callSubject('web_fetch', { url: `https://example.com/${'a'.repeat(200)}` }) ?? '';
    expect(long).toHaveLength(80);
    expect(long.endsWith('…')).toBe(true);
  });

  it('names a code tool by its own label', () => {
    expect(toolLabel('code_grep')).toBe('Search code');
  });

  it('marks memory, recall, renames, git, helper bots and images with their own icons', () => {
    expect(toolIconFor('chat_memory_remember')).toBe('memory');
    expect(toolIconFor('space_memory_forget')).toBe('memory');
    expect(toolIconFor('chat_recall_chats')).toBe('history');
    expect(toolIconFor('chat_rename')).toBe('pencil');
    expect(toolIconFor('chat_compact')).toBe('package');
    expect(toolIconFor('task_complete')).toBe('check');
    expect(toolIconFor('code_git_commit')).toBe('gitCommit');
    expect(toolIconFor('code_clone')).toBe('gitClone');
    expect(toolIconFor('code_edit_file')).toBe('diff');
    expect(toolIconFor('code_run')).toBe('terminal');
    expect(toolIconFor('chat_delegate')).toBe('group');
    expect(toolIconFor('code_grep')).toBe('file');
    expect(toolIconFor('jira_search_issues')).toBe('tool');
  });
});

describe('a run of work, folded', () => {
  it('reads as the thought and how many calls, once it is over', () => {
    const view = workFoldView(
      [
        { kind: 'thinking', text: 'Which issues?' },
        call('c1', 'github_list_branches', {}, { content: 'main' }),
        call('c2', 'github_read_file', {}, { content: 'x' }),
        call('c3', 'github_create_pull_request', {}, { content: '#12' }),
      ],
      { ...quiet, modelMs: 0 }
    );
    expect(view.label).toEqual({ kind: 'summary', text: 'Thought · 3 tool calls' });
    expect(view.callCount).toBe(3);
    expect(view.icon).toBe('tool');
    expect(view.foldable).toBe(true);
  });

  it('says where the time went: the model’s calls apart from the tools', () => {
    const view = workFoldView([call('c1', 'x', {}, { content: 'ok', durationMs: 1000 })], {
      ...quiet,
      modelMs: 2000,
    });
    expect(view.label).toEqual({ kind: 'summary', text: '1 tool call · 2s thinking, 1s in tools' });
  });

  it('says what is happening right now while the run is live', () => {
    const context = { ...quiet, live: true, modelMs: 0 };
    expect(workFoldView([call('c1', 'chat_rename')], context).label).toEqual({
      kind: 'pending',
      name: 'chat_rename',
      line: callLine('chat_rename', 'pending'),
    });
    expect(
      workFoldView([call('c1', 'chat_memory_remember')], { ...context, waitingOn: 'c1' }).label
    ).toMatchObject({ kind: 'waiting', name: 'chat_memory_remember' });
    expect(workFoldView([{ kind: 'thinking', text: 'Hmm' }], context).label).toEqual({
      kind: 'thinking',
      word: 'Thinking',
    });
  });

  it('a run of thinking keeps one word, picked by where it is; another run may read differently', () => {
    const context = { ...quiet, live: true, modelMs: 0 };
    const label = (seed: string) =>
      workFoldView([{ kind: 'thinking', text: 'Hmm' }], { ...context, seed }).label;
    expect(label('reply-1:0')).toEqual(label('reply-1:0'));
    expect(label('reply-1:0')).toEqual({ kind: 'thinking', word: thinkingWord('reply-1:0') });
    const words = new Set(
      Array.from({ length: 40 }, (_, index) => thinkingWord(`reply-${index}:0`))
    );
    expect(words.size).toBeGreaterThan(3);
    for (const word of words) expect(THINKING_WORDS).toContain(word);
    // A call under way still names the call, never a thinking word.
    expect(
      workFoldView([call('c1', 'chat_rename')], {
        ...context,
        pendingToolCalls: ['c1'],
        seed: 'reply-1:0',
      }).label
    ).toMatchObject({ kind: 'pending' });
  });

  it('is a plain line, not an empty fold, when the thinking has no text', () => {
    const view = workFoldView([{ kind: 'thinking', text: '  ' }], { ...quiet, modelMs: 0 });
    expect(view.foldable).toBe(false);
    expect(view.icon).toBe('brain');
    expect(view.label).toEqual({ kind: 'summary', text: 'Thought' });
  });

  it('reads as an error only when the latest answered call failed', () => {
    const steps = [
      call('c1', 'x', {}, { content: 'no', isError: true }),
      call('c2', 'x', {}, { content: 'ok' }),
    ];
    expect(workFoldView(steps, { ...quiet, modelMs: 0 }).failed).toBe(false);
    expect(workFoldView([...steps].reverse(), { ...quiet, modelMs: 0 }).failed).toBe(true);
  });

  it('in a plain chat, a pull request folds with the host reads; in a code chat it stands alone', () => {
    const messages = [
      row('a1', 'assistant', [use('c1', 'github_list_branches'), use('c2', 'github_read_file')]),
      row('r1', 'tool_results', [answer('c1', 'main'), answer('c2', 'not found')]),
      row('a2', 'assistant', [use('c3', 'github_create_pull_request')]),
      row('r2', 'tool_results', [
        answer(
          'c3',
          'Created pull request #12: Fix the timeout\n[Open on GitHub](https://github.com/acme/demo/pull/12)'
        ),
      ]),
      row('a3', 'assistant', [text('Pull request #12 is open against main.')]),
    ];
    const results = resultsById(messages);
    const kinds = (parts: Segment[]) => parts.map((part) => part.kind);
    const plain = segment(messages, results);
    expect(kinds(plain)).toEqual(['work', 'text']);
    const fold = plain[0];
    expect(
      fold.kind === 'work' && workFoldView(fold.steps, { ...quiet, modelMs: 0 }).label
    ).toEqual({
      kind: 'summary',
      text: '3 tool calls',
    });
    const code = segment(messages, results, { codeSpace: true });
    expect(kinds(code)).toEqual(['work', 'milestone', 'text']);
    const card = code[1];
    if (card.kind !== 'milestone') throw new Error('expected a milestone');
    const view = milestoneCardView(card.step, 'done', true);
    expect(view.sentence).toBe('Opened a pull request');
    expect(view.headline).toBe('Created pull request #12: Fix the timeout');
    expect(view.link).toEqual({
      label: 'Open on GitHub',
      url: 'https://github.com/acme/demo/pull/12',
    });
  });
});

describe('a rename the person asked for', () => {
  it('reads as an ordinary call in the reply’s fold, with its pencil', () => {
    const messages = [
      row('p1', 'prompt', [text('Call this chat something about the budget review.')]),
      row('a1', 'assistant', [use('c1', 'chat_rename', { title: 'Budget review' })]),
      row('r1', 'tool_results', [answer('c1', 'Renamed the chat to “Budget review”.')]),
      row('a2', 'assistant', [text('Done — this chat is now called Budget review.')]),
    ];
    const [turn] = groupTurns(messages);
    const parts = segment(turn.replies, resultsById(messages));
    expect(parts.map((part) => part.kind)).toEqual(['work', 'text']);
    const fold = parts[0];
    if (fold.kind !== 'work') throw new Error('expected a fold');
    expect(workFoldView(fold.steps, { ...quiet, modelMs: 0 }).label).toEqual({
      kind: 'summary',
      text: '1 tool call',
    });
    expect(toolIconFor('chat_rename')).toBe('pencil');
    expect(callLine('chat_rename', 'done')).toEqual({
      kind: 'verb',
      verb: '',
      label: toolLabel('chat_rename'),
    });
  });
});

describe('a reply’s ending and its actions', () => {
  it('says a failed reply’s error, and Stopped or Interrupted when it was cut short', () => {
    expect(replyEndNote(row('a', 'assistant', [], { status: 'failed', error: 'Boom' }))).toEqual({
      tone: 'error',
      text: 'Boom',
    });
    expect(replyEndNote(row('a', 'assistant', [], { status: 'failed' }))).toBeNull();
    expect(replyEndNote(row('a', 'assistant', [], { status: 'canceled' }))).toEqual({
      tone: 'quiet',
      text: 'Stopped.',
    });
    expect(replyEndNote(row('a', 'assistant', [], { status: 'interrupted' }))).toEqual({
      tone: 'quiet',
      text: 'Interrupted.',
    });
    expect(replyEndNote(row('a', 'assistant', []))).toBeNull();
  });

  it('shows Copy and Listen once there is prose and the reply has finished', () => {
    expect(showsReplyActions('Done.', false)).toBe(true);
    expect(showsReplyActions('Done.', true)).toBe(false);
    expect(showsReplyActions('', false)).toBe(false);
  });

  it('plays, pauses or offers Listen per reply', () => {
    expect(listenState(null, false, 't1')).toBe('idle');
    expect(listenState('t2', false, 't1')).toBe('idle');
    expect(listenState('t1', false, 't1')).toBe('playing');
    expect(listenState('t1', true, 't1')).toBe('paused');
  });

  it('shows the files the reply’s calls kept, but not a picture its image card already drew', () => {
    const file = (id: string, messageId: string | null): AttachmentView => ({
      id,
      filename: `${id}.png`,
      contentType: 'image/png',
      sizeBytes: 1,
      extractStatus: 'done',
      messageId,
    });
    const messages = [
      row('a1', 'assistant', [use('i1', 'chat_generate_image'), use('c1', 'x')]),
      row('r1', 'tool_results', [answer('i1', 'ok'), answer('c1', 'ok')]),
    ];
    const artifacts = [file('pic', 'r1'), file('other', 'elsewhere')];
    const rows = resultRowsById(messages);
    // No image card: the file shows under the reply.
    expect(inlineArtifacts(messages, [], artifacts, rows).map((a) => a.id)).toEqual(['pic']);
    // The image card drew it: not twice.
    const image: Segment = {
      kind: 'image',
      step: call('i1', 'chat_generate_image', {}, { content: 'ok' }),
    };
    expect(inlineArtifacts(messages, [image], artifacts, rows)).toEqual([]);
  });

  it('draws a file where the reply made it, with the words that follow after it', () => {
    const file = (id: string, messageId: string | null): AttachmentView => ({
      id,
      filename: `${id}.docx`,
      contentType: 'application/octet-stream',
      sizeBytes: 1,
      extractStatus: 'done',
      messageId,
    });
    const messages = [
      row('a1', 'assistant', [use('c1', 'chat_write_file'), use('c2', 'chat_write_file')]),
      row('r1', 'tool_results', [answer('c1', 'ok'), answer('c2', 'ok')]),
      row('a2', 'assistant', [use('c3', 'chat_write_file')]),
      row('r2', 'tool_results', [answer('c3', 'ok')]),
    ];
    const rows = resultRowsById(messages);
    const segments: Segment[] = [
      { kind: 'text', text: 'Here is the memo.' },
      {
        kind: 'work',
        modelMs: 0,
        steps: [
          call('c1', 'chat_write_file', {}, { content: 'ok' }),
          call('c2', 'chat_write_file', {}, { content: 'ok' }),
        ],
      },
      { kind: 'text', text: 'And the deck.' },
      { kind: 'work', modelMs: 0, steps: [call('c3', 'chat_write_file', {}, { content: 'ok' })] },
      { kind: 'text', text: 'Both are ready.' },
    ];
    const artifacts = [file('memo', 'r1'), file('notes', 'r1'), file('deck', 'r2')];
    const placed = placedArtifacts(messages, segments, artifacts, rows);
    expect([...placed.after].map(([index, files]) => [index, files.map((f) => f.id)])).toEqual([
      [1, ['memo', 'notes']],
      [3, ['deck']],
    ]);
    expect(placed.rest).toEqual([]);
    // A file whose call is not among the parts drawn still shows, under the reply.
    const loose = placedArtifacts(messages, [segments[0]], artifacts, rows);
    expect(loose.after.size).toBe(0);
    expect(loose.rest.map((f) => f.id)).toEqual(['memo', 'notes', 'deck']);
  });
});

describe('a note that woke the chat', () => {
  it('a finished task wait shows why it woke, with the tasks and their results folded', () => {
    const note = [
      'Task wait finished: the tasks it watched are done.',
      '- #2 [completed] Collect merged changes',
      '  Result: Twelve changes merged this quarter.',
      '- #3 [completed] Check open incidents',
      'Carry on from here: chat_task_list shows the whole plan.',
    ].join('\n');
    expect(wakeNoteView(note)).toEqual({
      headline: 'Task wait finished: the tasks it watched are done.',
      detail: [
        '- #2 [completed] Collect merged changes',
        '  Result: Twelve changes merged this quarter.',
        '- #3 [completed] Check open incidents',
      ].join('\n'),
    });
  });

  it('a sleep ending is one line, without the word to the model', () => {
    expect(
      wakeNoteView('Sleep finished: the time you asked to wait has passed. Carry on from here.')
    ).toEqual({ headline: 'Sleep finished: the time you asked to wait has passed.', detail: null });
  });

  it('a pull request update leads with the pull request and folds what happened', () => {
    const view = wakeNoteView(
      'Update on pull request #7 (acme/billing), which this chat is subscribed to:\n\n- CI failed.'
    );
    expect(view.headline).toBe(
      'Update on pull request #7 (acme/billing), which this chat is subscribed to.'
    );
    expect(view.detail).toBe('- CI failed.');
  });
});

describe('Copy', () => {
  const prompt = row('p1', 'prompt', [text('Rename this chat, then tell me.')]);
  const withCall: Segment[] = [
    {
      kind: 'work',
      modelMs: 0,
      steps: [call('c1', 'chat_rename', { title: 'X' }, { content: 'Renamed the chat to X.' })],
    },
    { kind: 'text', text: 'Renamed it to X.' },
  ];

  it('copies the prose, and offers the tool calls and the context behind the chevron', () => {
    const { text: plain, more } = replyCopies(withCall, [prompt]);
    expect(plain).toBe('Renamed it to X.');
    expect(more.map((choice) => choice.label)).toEqual([
      'Copy with tool calls',
      'Copy with context',
    ]);
    expect(more[0].text).toContain('Tool call: chat_rename');
    expect(more[1].text).toMatch(/^Prompt:\nRename this chat, then tell me\.\n\nReply:\nTool call/);
  });

  it('offers no tool calls on a reply that made none, only the context', () => {
    const { more } = replyCopies([{ kind: 'text', text: 'Hi.' }], [prompt]);
    expect(more.map((choice) => choice.label)).toEqual(['Copy with context']);
    expect(more[0].text).toBe('Prompt:\nRename this chat, then tell me.\n\nReply:\nHi.');
  });

  it('offers no context when the prompt has no text of its own', () => {
    const bare = row('p1', 'prompt', [text('<attachment name="a.txt">x</attachment>')]);
    expect(replyCopies(withCall, [bare]).more.map((choice) => choice.label)).toEqual([
      'Copy with tool calls',
    ]);
  });

  it('lists the plain copy first in the menu, and has no menu with nothing more to offer', () => {
    const { text: plain, more } = replyCopies(withCall, [prompt]);
    expect(copyMenu(plain, more).map((choice) => choice.label)).toEqual([
      'Copy text only',
      'Copy with tool calls',
      'Copy with context',
    ]);
    expect(copyMenu(plain, more)[0].text).toBe(plain);
    expect(copyMenu('Hi.', [])).toEqual([]);
  });

  it('opens and shuts the menu, shuts it on a pick, and shows Copied until it expires', () => {
    const fold = (
      actions: Parameters<typeof copyReducer>[1][],
      from: CopyState = initialCopyState
    ) => actions.reduce(copyReducer, from);
    expect(fold([{ type: 'toggle-menu' }])).toEqual({ copied: false, menuOpen: true });
    expect(fold([{ type: 'toggle-menu' }, { type: 'toggle-menu' }]).menuOpen).toBe(false);
    expect(fold([{ type: 'toggle-menu' }, { type: 'close-menu' }]).menuOpen).toBe(false);
    expect(fold([{ type: 'toggle-menu' }, { type: 'picked' }, { type: 'copied' }])).toEqual({
      copied: true,
      menuOpen: false,
    });
    expect(fold([{ type: 'copied' }, { type: 'copied-expired' }]).copied).toBe(false);
  });
});

describe('a tool script’s card', () => {
  const script = (result: Partial<ToolResult> | null = null) =>
    call(
      's1',
      'execute_tools',
      { summary: 'Reading the 12 open tickets and totalling hours', code: 'return 1;' },
      result
    );
  const told = (status: SubagentProgress['status'], toolCalls: number): SubagentProgress => ({
    toolUseId: 's1',
    status,
    steps: 1,
    maxSteps: 1,
    toolCalls,
    lastTool: 'jira_search_issues',
    startedAt: 0,
    finishedAt: null,
  });

  it('says steps are being worked through, what for, and how far it is: no word of a script', () => {
    const view = subagentCardView(script(), 'pending', told('running', 3), '4s');
    expect(view.sentence).toBe('Working through several steps');
    expect(view.inline).toContain('3 tool calls so far');
    expect(view.inline).toContain('4s');
    expect(view.liveCounts).toBe('3 tool calls so far');
    expect(view.task).toBe('Reading the 12 open tickets and totalling hours');
  });

  it('once done, counts the steps when it was told and leads with what they were for', () => {
    expect(
      subagentCardView(script({ content: 'ok' }), 'done', told('completed', 12), null)
    ).toMatchObject({
      sentence: 'Finished after 12 tool calls',
      inline: 'Reading the 12 open tickets and totalling hours',
      resultLabel: 'Result',
      running: false,
    });
    // After a reload nothing was streamed: the line still reads.
    expect(subagentCardView(script({ content: 'ok' }), 'done', null, null).sentence).toBe(
      'Worked through several steps'
    );
  });

  it('says so when the steps did not finish', () => {
    const view = subagentCardView(script({ content: 'boom', isError: true }), 'failed', null, null);
    expect(view).toMatchObject({ sentence: 'Some steps did not finish', resultLabel: 'Error' });
  });

  it('keeps the program a fold away, and has no transcript to open: the card is the whole of it', () => {
    const view = subagentCardView(script(), 'done', null, null);
    expect(view.script).toBe('return 1;');
    expect(view.transcriptLabel).toBeNull();
    expect(view.readOnly).toBe(false);
  });

  it('stopped by the person, says so and how far it got', () => {
    const view = subagentCardView(
      script({ content: 'stopped', isError: true }),
      'failed',
      told('interrupted', 40),
      null
    );
    expect(view.sentence).toBe('Stopped after 40 tool calls');
  });

  it('sent to the background, follows the run rather than the call that only started it', () => {
    const sent = call(
      's1',
      'execute_tools',
      { summary: 'Sweeping the year’s tickets', code: 'return 1;', task_id: 2, background: true },
      { content: 'Started a background script on #2.' }
    );
    expect(subagentCardView(sent, 'done', told('running', 900), '12m')).toMatchObject({
      sentence: 'Working through several steps in the background',
      running: true,
      taskRef: '#2',
      liveCounts: '900 tool calls so far',
    });
    expect(subagentCardView(sent, 'done', null, null)).toMatchObject({
      sentence: 'Steps sent to work in the background',
      resultLabel: 'Sent off',
    });
    expect(subagentCardView(sent, 'done', told('completed', 4_000), null).sentence).toBe(
      'Finished after 4000 tool calls'
    );
  });

  it('a helper bot’s card has no program to show', () => {
    expect(
      subagentCardView(call('d1', 'chat_delegate', { task: 'x' }, null), 'done', null, null).script
    ).toBeNull();
  });
});

describe('the helper bot card', () => {
  const delegate = (input: Record<string, unknown>, result: Partial<ToolResult> | null = null) =>
    call('d1', 'chat_delegate', input, result);

  it('a plain chat’s helper bot is read-only, names its model, and leads with its report once back', () => {
    const view = subagentCardView(
      delegate(
        { task: 'Read the sprint.\nEvery issue.', model: ' Reading model ' },
        { content: '\nTwo issues: OPS-41 and OPS-44.\nMore.' }
      ),
      'done',
      null,
      null
    );
    expect(view).toMatchObject({
      sentence: 'Helper bot reported',
      readOnly: true,
      model: 'Reading model',
      inline: 'Two issues: OPS-41 and OPS-44.',
      transcriptLabel: 'View transcript',
      running: false,
    });
  });

  it('a background helper bot says it was sent off, not that it reported, and names the task its report lands on', () => {
    const view = subagentCardView(
      delegate(
        { task: 'List what merged.\nAll of it.', task_id: 2, background: true },
        { content: 'Started a background helper bot on #2 “Collect merged changes”.' }
      ),
      'done',
      null,
      null
    );
    expect(view).toMatchObject({
      sentence: 'Helper bot sent to work in the background',
      inline: 'on task #2 · List what merged.',
      taskRef: '#2',
      running: false,
    });
  });

  it('a background helper bot’s card follows it while the stream tells: working, then how it ended', () => {
    const step = delegate(
      { task: 'List what merged.', task_id: '#2', background: true },
      { content: 'Started a background helper bot on #2 “Collect merged changes”.' }
    );
    const progress = (status: SubagentProgress['status']): SubagentProgress => ({
      toolUseId: 'd1',
      status,
      steps: 3,
      maxSteps: 15,
      toolCalls: 4,
      lastTool: 'code_read_file',
      startedAt: 0,
      finishedAt: status === 'running' ? null : 9,
    });
    expect(subagentCardView(step, 'done', progress('running'), '12s')).toMatchObject({
      sentence: 'Helper bot working in the background',
      inline: 'on task #2 · Reading a file · step 3 of 15 · 12s',
    });
    const ended = (status: SubagentProgress['status']) =>
      subagentCardView(step, 'done', progress(status), null).sentence;
    expect(ended('completed')).toBe('Background helper bot finished');
    expect(ended('failed')).toBe('Background helper bot failed');
    expect(ended('interrupted')).toBe('Background helper bot stopped');
    // A task named by its id, not its number, is not spelt out.
    expect(
      subagentCardView(
        delegate({ task: 'Go', task_id: '0f2c-id', background: true }, { content: 'Started.' }),
        'done',
        null,
        null
      )
    ).toMatchObject({ taskRef: null, inline: 'Go' });
  });

  it('a background helper bot goes on being followed after the reply that sent it is over', () => {
    const agent = (patch: Partial<BackgroundAgentView>): BackgroundAgentView => ({
      toolUseId: 'd1',
      taskId: null,
      taskNumber: null,
      title: 'List what merged',
      status: 'running',
      readOnly: true,
      script: false,
      scriptLine: null,
      steps: 37,
      maxSteps: 400,
      toolCalls: 50,
      lastTool: 'code_run',
      error: null,
      startedAt: '2026-12-22T10:00:00.000Z',
      finishedAt: null,
      ...patch,
    });
    const streamed = { ...progressOf(agent({ steps: 2 })) };
    // The stream stopped at step 2; the indicator read step 37.
    expect(subagentsShown({ d1: streamed }, [agent({})]).d1).toMatchObject({ steps: 37 });
    // Opened anew, the page has no stream at all.
    expect(subagentsShown({}, [agent({})]).d1).toMatchObject({ steps: 37, status: 'running' });
    // The stream is ahead of the last read while the reply goes on.
    expect(subagentsShown({ d1: { ...streamed, steps: 38 } }, [agent({})]).d1?.steps).toBe(38);
    // An end is the last word, whichever told it.
    const ended = agent({ status: 'completed', finishedAt: '2026-12-22T10:05:00.000Z' });
    expect(subagentsShown({ d1: { ...streamed, steps: 99 } }, [ended]).d1?.status).toBe(
      'completed'
    );
    expect(subagentsShown({ d1: progressOf(ended) }, [agent({})]).d1?.status).toBe('completed');
    // One the indicator does not know is left as the stream has it.
    expect(subagentsShown({ d1: streamed }, [])).toEqual({ d1: streamed });
  });

  it('a background helper bot’s answer is that it was sent off; it can be followed while it works', () => {
    const step = delegate({ task: 'Go', background: true }, { content: 'Started.' });
    const working: SubagentProgress = {
      toolUseId: 'd1',
      status: 'running',
      steps: 1,
      maxSteps: 9,
      toolCalls: 0,
      lastTool: null,
      startedAt: 0,
      finishedAt: null,
    };
    expect(subagentCardView(step, 'done', working, null)).toMatchObject({
      resultLabel: 'Sent off',
      transcriptLabel: 'Follow the helper bot',
    });
    expect(
      subagentCardView(delegate({ task: 'Go' }, { content: 'Found it.' }), 'done', null, null)
    ).toMatchObject({ resultLabel: 'Report', transcriptLabel: 'View transcript' });
  });

  it('a code chat’s helper bot is read-only only when its task says so', () => {
    const code = (readOnly: boolean) =>
      subagentCardView(
        call('d1', 'code_delegate', { task: 'Go', readOnly }),
        'pending',
        null,
        null
      );
    expect(code(true)).toMatchObject({ readOnly: true, sentence: 'Helper bot investigating' });
    expect(code(false)).toMatchObject({ readOnly: false, sentence: 'Helper bot working' });
  });

  it('one of the person’s bots, asked in a code space, reads under its own name', () => {
    const asked = (state: 'pending' | 'done' | 'failed' | 'waiting') =>
      subagentCardView(
        call('d1', 'code_ask_bot', { agent_id: 'b1', name: ' Reviewer ', task: 'Read main.ts' }),
        state,
        null,
        null
      );
    expect(asked('waiting').sentence).toBe('Waiting for permission to ask Reviewer');
    expect(asked('pending')).toMatchObject({
      sentence: 'Reviewer is working',
      transcriptLabel: 'Follow Reviewer',
    });
    expect(asked('done').sentence).toBe('Reviewer replied');
    // Folded, the card leads with what the bot said, not with the run's counts.
    const replied = subagentCardView(
      call(
        'd1',
        'code_ask_bot',
        { agent_id: 'b1', name: 'Reviewer', task: 'Read main.ts' },
        {
          content:
            'Helper bot done — 2 model calls, 1 tool call.\n\nReport:\nmain.ts is fine.\nMore.',
        }
      ),
      'done',
      null,
      null
    );
    expect(replied.inline).toBe('main.ts is fine.');
    expect(asked('failed').sentence).toBe('Reviewer could not finish');
  });

  it('shows its task’s first line while it starts, and Follow the helper bot while it runs', () => {
    const view = subagentCardView(
      delegate({ task: '\nRead the sprint.\nAll of it.' }),
      'pending',
      null,
      null
    );
    expect(view.inline).toBe('Read the sprint.');
    expect(view.transcriptLabel).toBe('Follow the helper bot');
  });

  it('says what it is doing, how far it is and for how long while the stream says it works', () => {
    const progress: SubagentProgress = {
      toolUseId: 'd1',
      status: 'running',
      steps: 2,
      maxSteps: 8,
      toolCalls: 1,
      lastTool: 'jira_search_issues',
      startedAt: 0,
      finishedAt: null,
    };
    const view = subagentCardView(delegate({ task: 'Go' }), 'pending', progress, '4s');
    expect(view.inline).toBe(`${toolLabel('jira_search_issues')} · step 2 of 8 · 4s`);
    expect(view.liveCounts).toBe('2 of 8 model calls · 1 tool call');
    expect(view.lastTool).toBe(toolLabel('jira_search_issues'));
    // A tool with words of its own says them; before its first call it is starting.
    expect(
      subagentCardView(
        delegate({ task: 'Go' }),
        'pending',
        { ...progress, lastTool: 'code_grep' },
        null
      ).inline
    ).toBe('Searching the code · step 2 of 8');
    expect(
      subagentCardView(
        delegate({ task: 'Go' }),
        'pending',
        { ...progress, steps: 0, lastTool: null },
        null
      ).inline
    ).toBe('Starting · step 0 of 8');
  });

  it('drops the live counts once the run is over', () => {
    const progress: SubagentProgress = {
      toolUseId: 'd1',
      status: 'completed',
      steps: 2,
      maxSteps: 8,
      toolCalls: 1,
      lastTool: null,
      startedAt: 0,
      finishedAt: 4000,
    };
    const view = subagentCardView(
      delegate({ task: 'Go' }, { content: 'Done.' }),
      'done',
      progress,
      '4s'
    );
    expect(view.live).toBeNull();
    expect(view.liveCounts).toBeNull();
    expect(view.inline).toBe('Done.');
  });

  it('says it is waiting for permission, or that it failed', () => {
    expect(subagentCardView(delegate({}), 'waiting', null, null).sentence).toBe(
      'Waiting for permission to start a helper bot'
    );
    expect(
      subagentCardView(delegate({}, { content: 'x', isError: true }), 'failed', null, null).sentence
    ).toBe('The helper bot failed');
  });
});

describe('the milestone card', () => {
  it('a commit shows its sha and subject, and View diff where the chat can open it, once done', () => {
    const step = call(
      'c1',
      'code_git_commit',
      {},
      { content: 'Committed on fix/x: 1a2b3c4 Fix the timeout' }
    );
    const view = milestoneCardView(step, 'done', true);
    expect(view.commit).toEqual({ sha: '1a2b3c4', branch: 'fix/x', subject: 'Fix the timeout' });
    expect(view.headline).toBe('1a2b3c4 Fix the timeout');
    expect(view.canShowCommit).toBe(true);
    expect(milestoneCardView(step, 'done', false).canShowCommit).toBe(false);
    expect(view.tone).toBe('done');
  });

  it('a failed call shows its first line, red', () => {
    const view = milestoneCardView(
      call(
        'c1',
        'code_git_push',
        {},
        { content: '\nrejected: non-fast-forward\nmore', isError: true }
      ),
      'failed',
      true
    );
    expect(view.failLine).toBe('rejected: non-fast-forward');
    expect(view.inline).toBe('rejected: non-fast-forward');
    expect(view.tone).toBe('failed');
    expect(view.link).toBeNull();
  });

  it('auto mode’s task_complete reads as the end of the task, or as needing the person', () => {
    const done = call(
      't1',
      'task_complete',
      { summary: 'Shipped it.', outcome: 'done' },
      { content: 'ok' }
    );
    expect(milestoneCardView(done, 'done', false)).toMatchObject({
      sentence: 'Task complete',
      headline: 'Shipped it.',
      tone: 'complete',
    });
    const ask = call(
      't1',
      'task_complete',
      { summary: 'Which branch?', outcome: 'needs_input' },
      { content: 'ok' }
    );
    expect(milestoneCardView(ask, 'done', false)).toMatchObject({
      sentence: 'Needs your input',
      tone: 'needs-input',
    });
    expect(milestoneCardView(call('t1', 'task_complete'), 'pending', false)).toMatchObject({
      sentence: 'Marking the task complete',
      tone: 'busy',
    });
  });

  it('keeps the host’s link off until the call is done', () => {
    const step = call(
      'c1',
      'github_create_pull_request',
      {},
      {
        content: 'Created pull request #12\n[Open on GitHub](https://github.com/acme/demo/pull/12)',
      }
    );
    expect(milestoneCardView(step, 'done', false).link).not.toBeNull();
    expect(milestoneCardView(step, 'pending', false).link).toBeNull();
  });
});

describe('the permission card', () => {
  const fold = (
    actions: Parameters<typeof permissionCardReducer>[1][],
    from: PermissionCardState = initialPermissionCardState
  ) => actions.reduce(permissionCardReducer, from);

  it('asks the owner with two split buttons: allow once, and deny', () => {
    expect(permissionCardText('chat_memory_remember', true, null).lead).toBe('Allow this?');
    const [allow, deny] = permissionButtons(initialPermissionCardState);
    expect(allow.main).toEqual({ decision: 'once', label: 'Allow once' });
    expect(deny.main).toEqual({ decision: 'deny', label: 'Deny' });
    expect(allow.more.map((choice) => choice.label)).toEqual([
      'Allow in this chat',
      'Always allow',
    ]);
    expect(deny.more.map((choice) => choice.label)).toEqual(['Block in this chat', 'Block always']);
    // One tick here, two everywhere; do-not-enter here, the solid hand everywhere.
    expect([...allow.more, ...deny.more].map((choice) => choice.glyph)).toEqual([
      'check',
      'double-check',
      'ban',
      'hand',
    ]);
    expect([allow.menuOpen, deny.menuOpen, allow.disabled]).toEqual([false, false, false]);
  });

  it('the allow arrow opens its menu, the deny arrow switches to the other, a second press shuts it', () => {
    const open = fold([{ type: 'toggle-menu', side: 'allow' }]);
    expect(permissionButtons(open).map((button) => button.menuOpen)).toEqual([true, false]);
    const other = fold([{ type: 'toggle-menu', side: 'deny' }], open);
    expect(permissionButtons(other).map((button) => button.menuOpen)).toEqual([false, true]);
    expect(fold([{ type: 'toggle-menu', side: 'deny' }], other).menu).toBeNull();
    expect(fold([{ type: 'close-menu' }], open).menu).toBeNull();
  });

  it('a tool the organization locks has no allow arrow, and the card says why', () => {
    const [allow, deny] = permissionButtons(fold([{ type: 'toggle-menu', side: 'allow' }]), true);
    expect(allow.more).toEqual([]);
    expect(allow.menuOpen).toBe(false);
    expect(deny.more).toHaveLength(2);
    expect(permissionCardText('outlook_send_mail', true, null, true).locked).toMatch(
      /Locked by your organization/
    );
    expect(permissionCardText('outlook_send_mail', true, null).locked).toBeNull();
  });

  it('tells anyone else the owner decides', () => {
    expect(permissionCardText('chat_memory_remember', false, null).lead).toBe(
      'Waiting for the owner'
    );
  });

  it('shows what the call will send, when the call is in view', () => {
    const block = {
      type: 'tool_use' as const,
      id: 'c1',
      name: 'chat_memory_remember',
      input: { note: 'OPS-41 carries over' },
    };
    expect(permissionCardText('chat_memory_remember', true, block).input).toBe(
      '{\n  "note": "OPS-41 carries over"\n}'
    );
    expect(permissionCardText('chat_memory_remember', true, null).input).toBeNull();
  });

  it('choosing from a menu closes it, turns every button off, and the main button says what is on its way', () => {
    const state = fold([
      { type: 'toggle-menu', side: 'allow' },
      { type: 'decide', decision: 'chat' },
    ]);
    const [allow, deny] = permissionButtons(state);
    expect(state.menu).toBeNull();
    expect([allow.disabled, deny.disabled]).toEqual([true, true]);
    expect(allow.main.label).toBe('Allowing…');
    expect(deny.main.label).toBe('Deny');
    expect(
      permissionButtons(fold([{ type: 'decide', decision: 'deny-always' }]))[1].main.label
    ).toBe('Blocking…');
    expect(fold([{ type: 'toggle-menu', side: 'deny' }], state).menu).toBeNull();
  });

  it('ignores a second press while the first is on its way', () => {
    expect(
      fold([
        { type: 'decide', decision: 'once' },
        { type: 'decide', decision: 'deny' },
      ]).busy
    ).toBe('once');
  });

  it('a refused answer puts the buttons back and says why; the next press clears it', () => {
    const refused = fold([
      { type: 'decide', decision: 'always' },
      { type: 'refused', error: 'Your organization locks this tool.' },
    ]);
    expect(refused).toEqual({
      busy: null,
      error: 'Your organization locks this tool.',
      menu: null,
    });
    expect(permissionButtons(refused).every((button) => !button.disabled)).toBe(true);
    expect(fold([{ type: 'decide', decision: 'deny' }], refused)).toEqual({
      busy: 'deny',
      error: null,
      menu: null,
    });
  });
});
