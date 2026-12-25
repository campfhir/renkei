import {
  SCRIPT_ANSWER_MAX_CHARS,
  decideScriptCall,
  scriptAnswerOf,
  SCRIPT_RECORD_MAX_CALLS,
  emptyTally,
  scriptFailed,
  scriptReport,
  scriptSummaryOf,
  scriptTimeLimit,
  scriptTranscript,
  tallyCall,
  type ScriptCallRecord,
  type ScriptTally,
  type ScriptOutcome,
  type ScriptSurface,
} from './execute-tools.model';
import { emptyLayers, type ToolKind, type ToolLayers } from './tool-decision';

/** A chat with a search, a comment, a file write of its own, a card and a helper. */
function surface(
  layers: Partial<ToolLayers> = {},
  extra: Partial<ScriptSurface> = {}
): ScriptSurface {
  return {
    kinds: new Map<string, ToolKind>([
      ['jira_search', 'read'],
      ['jira_add_comment', 'act'],
      ['chat_write_file', 'act'],
      ['outlook_send_preview', 'read'],
      ['chat_delegate', 'read'],
    ]),
    unscriptable: new Set(['chat_delegate']),
    // Decided as Auto mode decides: nothing but the chat's own tools runs unasked.
    layers: {
      ...emptyLayers(),
      auto: { highRisk: (name) => !name.startsWith('chat_') },
      ...layers,
    },
    ...extra,
  };
}

describe('what a script may call', () => {
  it('runs a tool that only reads', () => {
    expect(decideScriptCall(surface(), 'jira_search')).toEqual({ run: true, kind: 'read' });
  });

  it('runs an act the person does not hold as high risk', () => {
    expect(decideScriptCall(surface(), 'chat_write_file')).toEqual({ run: true, kind: 'act' });
  });

  it('refuses an act the person would be asked about, and says to make the call in the open', () => {
    const decision = decideScriptCall(surface(), 'jira_add_comment');
    expect(decision.run).toBe(false);
    expect(decision).toMatchObject({ why: expect.stringContaining('outside the script') });
  });

  it('runs that act once the person always allows it', () => {
    const allowed = surface({ user: { allow: new Set(['jira_add_comment']), deny: new Set() } });
    expect(decideScriptCall(allowed, 'jira_add_comment')).toEqual({ run: true, kind: 'act' });
  });

  it('never runs a tool the organization locked, even one the person always allows', () => {
    const locked = surface({
      locked: new Set(['jira_add_comment']),
      user: { allow: new Set(['jira_add_comment']), deny: new Set() },
    });
    expect(decideScriptCall(locked, 'jira_add_comment').run).toBe(false);
  });

  it('keeps a blocked tool blocked, a read included', () => {
    const blocked = surface({ user: { allow: new Set(), deny: new Set(['jira_search']) } });
    expect(decideScriptCall(blocked, 'jira_search')).toEqual({
      run: false,
      why: 'The person has blocked jira_search.',
    });
  });

  it('refuses a card and a helper: there is nobody inside a script to show or hand to', () => {
    expect(decideScriptCall(surface(), 'outlook_send_preview').run).toBe(false);
    expect(decideScriptCall(surface(), 'chat_delegate').run).toBe(false);
  });

  it('refuses a tool the chat does not have', () => {
    expect(decideScriptCall(surface(), 'salesforce_delete_everything')).toMatchObject({
      run: false,
      why: expect.stringContaining('no tool salesforce_delete_everything'),
    });
  });

  it('refuses what the turn goes without, with the turn’s own words', () => {
    const temporary = surface(
      {},
      { unavailable: new Map([['chat_write_file', 'A temporary chat keeps nothing.']]) }
    );
    expect(decideScriptCall(temporary, 'chat_write_file')).toEqual({
      run: false,
      why: 'A temporary chat keeps nothing.',
    });
  });
});

describe('what a script is told a tool answered', () => {
  const result = (text: string, more: object = {}) => ({
    content: [{ type: 'text', text }],
    isError: false,
    meta: {},
    ...more,
  });

  it('hands over the structured answer as data', () => {
    expect(scriptAnswerOf(result('2 issues', { structuredContent: { keys: ['A-1'] } }))).toEqual({
      text: '2 issues',
      data: { keys: ['A-1'] },
      isError: false,
    });
  });

  it('reads text that is JSON as data, and leaves prose as text alone', () => {
    expect(scriptAnswerOf(result('[{"key":"A-1"}]')).data).toEqual([{ key: 'A-1' }]);
    expect(scriptAnswerOf(result('Found A-1 {roughly}')).data).toBeNull();
  });

  it('says a failure is one', () => {
    expect(scriptAnswerOf({ ...result('no such issue'), isError: true }).isError).toBe(true);
  });

  it('cuts a very long answer and says so, with no half-read data', () => {
    const answer = scriptAnswerOf(result(`[${'1,'.repeat(SCRIPT_ANSWER_MAX_CHARS)}1]`));
    expect(answer.text).toContain('[cut: ');
    expect(answer.data).toBeNull();
  });
});

const call = (more: Partial<ScriptCallRecord>): ScriptCallRecord => ({
  id: 0,
  tool: 'jira_search',
  args: {},
  answer: { text: 'ok', data: null, isError: false },
  refused: false,
  durationMs: 12,
  ...more,
});

const tallied = (calls: ScriptCallRecord[]): ScriptTally => calls.reduce(tallyCall, emptyTally());

const ended = (more: Partial<ScriptOutcome> = {}): ScriptOutcome => ({
  exitCode: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  interrupted: false,
  truncated: false,
  timeoutMs: 120_000,
  ...more,
});

describe('what the model reads back', () => {
  it('gives the return value, what was printed, and the tools that were called', () => {
    const report = scriptReport(
      ended({ returned: { total: 3 }, stdout: 'done\n' }),
      tallied([
        call({ id: 0 }),
        call({ id: 1, tool: 'jira_get_issue' }),
        call({ id: 2, tool: 'jira_get_issue' }),
      ])
    );
    expect(report).toContain('The script finished.');
    expect(report).toContain('Tool calls made: jira_search, jira_get_issue ×2.');
    expect(report).toContain('"total": 3');
    expect(report).toContain('Printed:\ndone');
  });

  it('names what a failed script already did, and what it was not let do', () => {
    const report = scriptReport(
      ended({ exitCode: 1, stderr: 'Error: boom' }),
      tallied([
        call({ id: 0, tool: 'chat_write_file' }),
        call({
          id: 1,
          tool: 'jira_add_comment',
          refused: true,
          answer: { text: 'needs permission', data: null, isError: true },
        }),
      ])
    );
    expect(report).toContain('The script failed.');
    expect(report).toContain('Tool calls made: chat_write_file.');
    expect(report).toContain('Not run from the script: jira_add_comment.');
    expect(report).toContain('Error:\nError: boom');
  });

  it('tells the model what each failed call said, in the tool’s own words, once each', () => {
    const failed = {
      text: 'OPS-9 does not exist\nor you cannot see it',
      data: null,
      isError: true,
    };
    const report = scriptReport(
      ended(),
      tallied([
        call({ id: 0, tool: 'jira_get_issue', answer: failed }),
        call({ id: 1, tool: 'jira_get_issue', answer: failed }),
        call({ id: 2, tool: 'jira_get_issue' }),
      ])
    );
    expect(report).toContain('Tool calls made: jira_get_issue ×3. 2 of them failed.');
    expect(report).toContain(
      'Calls that failed or were not run:\n- jira_get_issue: OPS-9 does not exist or you cannot see it'
    );
    expect(report.match(/OPS-9 does not exist/g)).toHaveLength(1);
  });

  it('says a script ran out of time, and that what it printed is not the whole work', () => {
    const report = scriptReport(
      ended({ exitCode: null, timedOut: true, stopped: 'time', stdout: 'read 40 of 90\n' }),
      emptyTally()
    );
    expect(report).toContain('stopped at its 2 min limit');
    expect(report).toContain('the work is NOT complete');
    expect(report).toContain('Printed:\nread 40 of 90');
  });

  it('a stopped script that wrapped up is still not finished: its return is what it had by then', () => {
    const outcome = ended({ stopped: 'stopped', interrupted: true, returned: { read: 40 } });
    expect(scriptFailed(outcome)).toBe(true);
    const report = scriptReport(outcome, tallied([call({ id: 0 })]));
    expect(report).toContain('The script was stopped before it finished.');
    expect(report).toContain('It returned what it had by then');
    expect(report).toContain('"read": 40');
    expect(report).toContain('Tool calls made: jira_search.');
  });

  it('names a long limit in hours', () => {
    expect(
      scriptReport(ended({ stopped: 'time', timeoutMs: 8 * 3_600_000 }), emptyTally())
    ).toContain('at its 8 h limit');
  });

  it('keeps warnings to itself when the script finished', () => {
    expect(scriptReport(ended({ stderr: 'a warning' }), emptyTally())).not.toContain('a warning');
  });
});

describe('the record of a run', () => {
  it('is each call and its answer, in order, keyed under the script’s own call', () => {
    const transcript = scriptTranscript(
      'toolu_1',
      tallied([
        call({ id: 0, args: { jql: 'x' } }),
        call({ id: 1, answer: { text: 'nope', data: null, isError: true } }),
      ])
    );
    expect(transcript).toHaveLength(4);
    expect(transcript[0]).toEqual({
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'toolu_1:0', name: 'jira_search', input: { jql: 'x' } }],
    });
    expect(transcript[3].content[0]).toMatchObject({
      type: 'tool_result',
      toolUseId: 'toolu_1:1',
      content: 'nope',
      isError: true,
    });
  });
});

describe('a script of thousands of calls', () => {
  it('counts every call and keeps only the latest for the record', () => {
    const tally = emptyTally();
    for (let id = 0; id < SCRIPT_RECORD_MAX_CALLS + 50; id += 1) tallyCall(tally, call({ id }));
    expect(tally.total).toBe(SCRIPT_RECORD_MAX_CALLS + 50);
    expect(tally.ran.get('jira_search')).toBe(SCRIPT_RECORD_MAX_CALLS + 50);
    expect(tally.recent).toHaveLength(SCRIPT_RECORD_MAX_CALLS);
    expect(tally.recent[0].id).toBe(50);
  });

  it('cuts a long answer and long arguments in the record', () => {
    const tally = tallied([
      call({
        args: { body: 'x'.repeat(10_000) },
        answer: { text: 'y'.repeat(50_000), data: { big: true }, isError: false },
      }),
    ]);
    expect(tally.recent[0].answer.text.length).toBeLessThan(5_000);
    expect(tally.recent[0].answer.data).toBeNull();
    expect(JSON.stringify(tally.recent[0].args).length).toBeLessThan(2_100);
  });
});

describe('how long a script may run', () => {
  const limits = { defaultMs: 120_000, inTurnMaxMs: 300_000, maxMs: 8 * 3_600_000 };

  it('takes the default with nothing asked', () => {
    expect(scriptTimeLimit(undefined, false, limits)).toEqual({ ok: true, timeoutMs: 120_000 });
  });

  it('one the reply waits on has what the turn can spare, and is told how to run longer', () => {
    expect(scriptTimeLimit(300, false, limits)).toEqual({ ok: true, timeoutMs: 300_000 });
    const refused = scriptTimeLimit(3_600, false, limits);
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.message).toContain('background: true');
  });

  it('one in the background has up to the day', () => {
    expect(scriptTimeLimit(3_600, true, limits)).toEqual({ ok: true, timeoutMs: 3_600_000 });
    expect(scriptTimeLimit(48 * 3_600, true, limits)).toEqual({
      ok: true,
      timeoutMs: 8 * 3_600_000,
    });
  });
});

describe('the line the person reads', () => {
  it('is the model’s summary on one line, cut when it runs on', () => {
    expect(scriptSummaryOf('  Reading the\n open tickets ')).toBe('Reading the open tickets');
    expect(scriptSummaryOf('x'.repeat(500)).endsWith('…')).toBe(true);
    expect(scriptSummaryOf(undefined)).toBe('');
  });
});
