import type { Json } from '@renkei/db';
import { untrustedBlock } from '@renkei/agents';
import type { ActionBatchView, AttemptView, RunDetail } from '@/lib/agents/runs-view';
import {
  CLAMP_CHARS,
  clampOf,
  initialTranscriptState,
  isOpen,
  resultOf,
  taskTranscript,
  transcriptReducer,
  type TranscriptCall,
  type TranscriptEntry,
} from './task-transcript.model';

const turn = (
  attempt: number,
  detail: { [key: string]: Json },
  patch: Partial<AttemptView> = {}
): AttemptView => ({
  stepId: 'turn',
  stepIndex: 0,
  attempt,
  iteration: 0,
  status: 'succeeded',
  outcome: null,
  outcomeCode: null,
  toolCallCount: Array.isArray(detail.toolCalls) ? detail.toolCalls.length : 0,
  startedAt: null,
  finishedAt: null,
  detail,
  redacted: false,
  ...patch,
});

const run = (patch: Partial<RunDetail> = {}): RunDetail => ({
  id: 'run-1',
  status: 'succeeded',
  title: 'Follow-up for the budget review',
  triggerKind: 'chat',
  errorKind: null,
  error: null,
  createdAt: '2026-12-01T16:12:00.000Z',
  startedAt: null,
  finishedAt: null,
  durationMs: null,
  resumeCount: 0,
  resumedAt: null,
  definition: null,
  attempts: [],
  batches: [],
  activeMs: 0,
  initialStateRedacted: false,
  resumeGuidance: null,
  ...patch,
});

const batch = (patch: Partial<ActionBatchView> = {}): ActionBatchView => ({
  id: 'batch-1',
  turn: 2,
  status: 'completed',
  reviewReason: 'owner',
  acceptedBy: 'ada',
  createdAt: '2026-12-01T16:13:00.000Z',
  finishedAt: '2026-12-01T16:14:00.000Z',
  summary: 'Send the follow-up.',
  actions: [
    {
      tool: 'outlook_send_mail',
      args: { to: ['grace@example.com'], subject: 'Budget review', body: 'We agreed…' },
      reason: 'The follow-up Grace asked for.',
    },
  ],
  results: [
    {
      tool: 'outlook_send_mail',
      outcome: 'succeeded',
      text: untrustedBlock('tool:outlook_send_mail', 'Sent.'),
      durationMs: 120,
    },
  ],
  comment: null,
  actionCount: 1,
  ...patch,
});

/** The search turn: it thinks, says what it will do, searches, and says what it found. */
const searched = turn(1, {
  assistant: [
    { type: 'thinking', thinking: 'Grace wants the notes; search the mail first.' },
    { type: 'text', text: 'Let me find the **budget review** thread.' },
    { type: 'tool_use', id: 'tu_1', name: 'outlook_bulk_search_messages', input: {} },
  ],
  toolCalls: [
    {
      tool: 'outlook_bulk_search_messages',
      toolUseId: 'tu_1',
      argsPreview: '{"query":"Budget review"}',
      durationMs: 840,
    },
    { tool: 'memory_remember', free: true, argsPreview: '{"note":"Grace owns the budget"}' },
  ],
  results: [
    {
      type: 'tool_result',
      toolUseId: 'tu_1',
      content: untrustedBlock(
        'tool:outlook_bulk_search_messages',
        '[{"subject":"Budget review","from":"grace@example.com"}]'
      ),
    },
  ],
});

const kinds = (entries: TranscriptEntry[]) => entries.map((entry) => entry.kind);
const calls = (entries: TranscriptEntry[]) =>
  entries.filter((entry): entry is TranscriptCall => entry.kind === 'call');

describe('how it did it, read as a conversation', () => {
  it('lays out its thinking, its words and its calls in the order it wrote them', () => {
    const entries = taskTranscript(run({ attempts: [searched] }), null);
    expect(kinds(entries)).toEqual(['thinking', 'words', 'call', 'call']);
    expect(entries[1]).toMatchObject({ text: 'Let me find the **budget review** thread.' });
    const [search, remembered] = calls(entries);
    expect(search).toMatchObject({
      what: 'Bulk search messages',
      about: 'Budget review',
      change: false,
      builtIn: false,
      state: 'done',
      durationMs: 840,
    });
    expect(remembered.builtIn).toBe(true);
  });

  it('shows what came back without the untrusted fence, JSON laid out', () => {
    const [search] = calls(taskTranscript(run({ attempts: [searched] }), null));
    expect(search.result).toEqual({
      text: '[\n  {\n    "subject": "Budget review",\n    "from": "grace@example.com"\n  }\n]',
      error: false,
      shape: 'json',
      clamp: null,
    });
    expect(search.result?.text).not.toContain('<untrusted');
  });

  it('a call that did not work comes back as an error', () => {
    const broke = turn(1, {
      toolCalls: [{ tool: 'jira_get_issue', argsPreview: '{"key":"OPS-7"}', isError: true }],
      results: [],
    });
    const [call] = calls(taskTranscript(run({ attempts: [broke] }), null));
    expect(call.state).toBe('failed');
    expect(call.result).toBeNull();
    expect(resultOf('Issue OPS-7 does not exist.', true)).toMatchObject({
      error: true,
      shape: 'text',
    });
  });

  it('a turn kept before its reply was shows its words, then its calls', () => {
    const old = turn(1, {
      llmSummary: 'Looking up OPS-7.',
      toolCalls: [
        { tool: 'jira_get_issue', argsPreview: '{"key":"OPS-7"}', resultPreview: 'Open' },
      ],
    });
    const entries = taskTranscript(run({ attempts: [old] }), null);
    expect(kinds(entries)).toEqual(['words', 'call']);
    expect(calls(entries)[0].result).toMatchObject({ text: 'Open', shape: 'text' });
  });

  it('draws the changes it staged where it staged them, with what became of each', () => {
    const staging = turn(2, {
      assistant: [
        { type: 'text', text: 'Sending Grace the notes.' },
        { type: 'tool_use', id: 'tu_2', name: 'stage_actions', input: {} },
      ],
      toolCalls: [{ tool: 'stage_actions', toolUseId: 'tu_2', free: true, staged: 1 }],
    });
    const entries = taskTranscript(
      run({ attempts: [searched, staging], batches: [batch()] }),
      null
    );
    expect(kinds(entries).slice(4)).toEqual(['words', 'batch', 'call']);
    expect(entries[5]).toMatchObject({
      heading: 'Proposed 1 change',
      summary: 'Send the follow-up.',
      verdict: 'Accepted and carried out.',
      hidden: false,
    });
    expect(entries[6]).toMatchObject({
      what: 'Send mail',
      about: 'to grace@example.com · “Budget review”',
      change: true,
      state: 'done',
      reason: 'The follow-up Grace asked for.',
      result: { text: 'Sent.', error: false },
    });
  });

  it('a change waiting on a go-ahead says so, and one declined was not made', () => {
    const waiting = taskTranscript(
      run({ status: 'waiting', batches: [batch({ turn: 1, status: 'proposed', results: [] })] }),
      null
    );
    expect(calls(waiting)[0].state).toBe('asked');
    expect(waiting[0]).toMatchObject({ verdict: 'Waiting for your go-ahead.' });
    const declined = taskTranscript(
      run({ batches: [batch({ turn: 1, status: 'declined', results: [] })] }),
      null
    );
    expect(calls(declined)[0].state).toBe('not-made');
  });

  it('a turn this viewer may not read is counted, its batch shown without its content', () => {
    const entries = taskTranscript(
      run({
        attempts: [turn(1, {}, { redacted: true, detail: undefined, toolCallCount: 3 })],
        batches: [
          batch({
            turn: 1,
            summary: undefined,
            actions: undefined,
            results: undefined,
            comment: undefined,
          }),
        ],
      }),
      null
    );
    expect(entries).toEqual([
      { kind: 'hidden', key: 'turn-1-hidden', calls: 3 },
      expect.objectContaining({ kind: 'batch', hidden: true }),
    ]);
  });

  it('says how it finished, without repeating the answer the page already shows', () => {
    const finished = turn(2, {
      assistant: [
        { type: 'text', text: 'All sent.' },
        { type: 'tool_use', id: 'tu_9', name: 'finish_run', input: {} },
      ],
      toolCalls: [{ tool: 'finish_run', toolUseId: 'tu_9', free: true }],
      finish: 'done',
      llmSummary: 'Sent Grace the budget review notes.',
    });
    expect(
      taskTranscript(run({ attempts: [finished] }), 'Sent Grace the budget review notes.')
    ).toEqual([
      { kind: 'words', key: 'turn-2-0', text: 'All sent.' },
      { kind: 'finish', key: 'turn-2-finish', text: 'Finished — the goal was met.', failed: false },
    ]);
    const gaveUp = turn(2, { finish: 'failed', llmSummary: 'The mailbox would not open.' });
    expect(kinds(taskTranscript(run({ attempts: [gaveUp] }), 'It could not finish this.'))).toEqual(
      ['words', 'finish']
    );
  });

  it('what it was told on a later turn and what it asked you are notes on the side', () => {
    const resumed = turn(2, {
      opening: 'Try the shared mailbox instead.',
      pause: { kind: 'question', toolUseId: 'tu_q', message: 'Which mailbox?' },
      toolCalls: [{ tool: 'ask_person', toolUseId: 'tu_q', free: true }],
    });
    const entries = taskTranscript(run({ attempts: [resumed] }), null);
    expect(entries).toEqual([
      expect.objectContaining({
        kind: 'note',
        label: 'Told the bot',
        text: 'Try the shared mailbox instead.',
      }),
      expect.objectContaining({ kind: 'note', label: 'Asked you', text: 'Which mailbox?' }),
    ]);
  });
});

describe('what came back, as a bubble', () => {
  it('is Markdown when it is written as Markdown, and plain lines otherwise', () => {
    expect(resultOf('## Found\n- OPS-7\n- OPS-8', false).shape).toBe('markdown');
    expect(resultOf('Subject: Budget review\nFrom: Grace', false).shape).toBe('text');
    expect(resultOf('{"cut": "short… [truncated]', false).shape).toBe('text');
  });

  it('a long one is clamped, by its lines or its length', () => {
    expect(clampOf('short')).toBeNull();
    expect(clampOf(Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n'))).toEqual({
      showAll: 'Show all (20 lines)',
    });
    expect(clampOf('x'.repeat(CLAMP_CHARS + 400))).toEqual({
      showAll: 'Show all (1,000 characters)',
    });
  });

  it('Show all opens one bubble, and Show less closes it again', () => {
    const opened = transcriptReducer(initialTranscriptState, { type: 'toggle', key: 'a' });
    expect(isOpen(opened, 'a')).toBe(true);
    expect(isOpen(opened, 'b')).toBe(false);
    expect(isOpen(transcriptReducer(opened, { type: 'toggle', key: 'a' }), 'a')).toBe(false);
  });
});
