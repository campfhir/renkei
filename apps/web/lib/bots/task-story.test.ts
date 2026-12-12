import type { Json } from '@renkei/db';
import type { AttemptView, RunDetail } from '@/lib/agents/runs-view';
import {
  FOUND_NOTHING,
  NO_ANSWER,
  STILL_WORKING,
  callViewOf,
  outcomeLine,
  stepNote,
  stepsLine,
  taskAsk,
  taskOutcome,
  taskSteps,
} from './task-story';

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

describe('what was asked', () => {
  it('is the message a chat handed the bot, with who asked and where', () => {
    expect(
      taskAsk(
        run({
          initialState: {
            message: ' Write up the budget review. ',
            from: 'Ada Lovelace (ada@example.com)',
            chat: 'Budget review notes',
          },
        })
      )
    ).toEqual({
      text: 'Write up the budget review.',
      from: 'Ada Lovelace (ada@example.com)',
      chat: 'Budget review notes',
    });
  });

  it('is nothing for a task no words started, or one whose start this viewer may not read', () => {
    expect(taskAsk(run({ initialState: { subject: 'Invoice' } })).text).toBeNull();
    expect(taskAsk(run()).text).toBeNull();
  });
});

describe('what came of it', () => {
  it('a finished task is the bot’s own answer', () => {
    const done = run({ attempts: [turn(1, { finish: 'done', result: 'Sent it to 5 people.' })] });
    expect(taskOutcome(done)).toEqual({
      heading: 'Outcome',
      text: 'Sent it to 5 people.',
      tone: 'done',
    });
  });

  it('a finished task that said nothing says so', () => {
    expect(taskOutcome(run()).text).toBe(NO_ANSWER);
  });

  it('one that found nothing to do says why when the bot did, and plainly when it did not', () => {
    const why = run({
      status: 'stopped',
      attempts: [turn(1, { finish: 'nothing_to_do', llmSummary: 'No decisions were made.' })],
    });
    expect(taskOutcome(why).text).toBe('No decisions were made.');
    expect(taskOutcome(run({ status: 'stopped' })).text).toBe(FOUND_NOTHING);
  });

  it('a failed task says what happened in its own recorded words', () => {
    const failed = run({ status: 'failed', errorKind: 'config', error: 'Zoom is not connected.' });
    expect(taskOutcome(failed)).toEqual({
      heading: 'What happened',
      text: 'Zoom is not connected.',
      tone: 'failed',
    });
  });

  it('a failed task with no recorded words gives the short reason for its kind', () => {
    expect(taskOutcome(run({ status: 'failed', errorKind: 'timeout' })).text).toBe(
      'Used its active time.'
    );
  });

  it('a task waiting on a go-ahead leaves the saying to the ask’s own card', () => {
    expect(taskOutcome(run({ status: 'waiting' })).text).toBeNull();
  });

  it('a task waiting on a sign-in has no card, so the outcome says it', () => {
    expect(taskOutcome(run({ status: 'waiting', errorKind: 'needs-sign-in' })).text).toBe(
      'Paused until you sign in.'
    );
  });

  it('a task under way says it is still working', () => {
    expect(taskOutcome(run({ status: 'running' })).text).toBe(STILL_WORKING);
  });
});

describe('an outcome on one line of a list', () => {
  it('drops the markdown marks and runs the lines together', () => {
    expect(
      outcomeLine('## Sent\n\n- **Ada** sends the forecast\n- See [the plan](https://x.test)')
    ).toBe('Sent Ada sends the forecast See the plan');
  });

  it('cuts a long one short', () => {
    const line = outcomeLine('word '.repeat(100), 40);
    expect(line).toHaveLength(40);
    expect(line?.endsWith('…')).toBe(true);
  });

  it('is nothing when there is nothing to say', () => {
    expect(outcomeLine(null)).toBeNull();
    expect(outcomeLine(' \n ')).toBeNull();
  });
});

describe('the steps it took', () => {
  const worked = run({
    attempts: [
      turn(1, {
        toolCalls: [
          {
            tool: 'zoom_get_meeting_summary',
            argsPreview: '{"query":"Budget review"}',
            resultPreview: '48 minutes',
          },
          { tool: 'remember', free: true, argsPreview: '{}' },
          { tool: 'stage_actions', argsPreview: '{}', staged: 1 },
        ],
      }),
    ],
    batches: [
      {
        id: 'batch-1',
        turn: 1,
        status: 'completed',
        reviewReason: null,
        acceptedBy: 'auto',
        createdAt: '2026-12-01T16:12:30.000Z',
        finishedAt: null,
        summary: 'Send the follow-up',
        actions: [
          {
            tool: 'outlook_send_mail',
            args: { to: ['grace@example.com'], subject: 'Budget review', body: 'We agreed…' },
            reason: 'The follow-up.',
          },
        ],
        results: [
          { tool: 'outlook_send_mail', outcome: 'succeeded', text: 'Sent.', durationMs: 120 },
        ],
        actionCount: 1,
      },
    ],
  });

  it('lists what it read and what it changed in order, by plain name, without its own bookkeeping', () => {
    const story = taskSteps(worked);
    expect(story.steps.map((step) => [step.ordinal, step.change, step.state])).toEqual([
      [1, false, 'done'],
      [2, true, 'done'],
    ]);
    expect(story.steps[1]).toMatchObject({
      what: 'Send mail',
      about: 'to grace@example.com · “Budget review”',
      result: 'Sent.',
    });
    expect(stepsLine(story)).toBe('2 steps');
  });

  it('lays a step’s arguments out as an approval card would', () => {
    const [read, sent] = taskSteps(worked).steps;
    expect(read.call).toEqual({
      kind: 'fields',
      rows: [{ label: 'query', value: 'Budget review' }],
    });
    expect(read.about).toBe('Budget review');
    expect(sent.call).toMatchObject({ kind: 'email', subject: 'Budget review' });
  });

  it('a call recorded cut short keeps its text as it was recorded', () => {
    expect(callViewOf('x', '{"body":"long… [truncated]')).toBeNull();
    const cut = run({
      attempts: [turn(1, { toolCalls: [{ tool: 'x_read', argsPreview: '{"body":"long…' }] })],
    });
    expect(taskSteps(cut).steps[0]).toMatchObject({ call: null, raw: '{"body":"long…' });
  });

  it('a change that was declined is listed as not done, and one that broke as not having worked', () => {
    expect(stepNote('not-made')).toBe('not done: declined or skipped');
    expect(stepNote('failed')).toBe('did not work');
    expect(stepNote('done')).toBeNull();
  });

  it('a change it has prepared and not made yet waits for a go-ahead, then is being done', () => {
    const [batch] = worked.batches;
    const waiting = run({
      status: 'waiting',
      attempts: worked.attempts,
      batches: [{ ...batch, status: 'proposed', results: [] }],
    });
    expect(taskSteps(waiting).steps[1].state).toBe('asked');
    const approved = run({
      attempts: worked.attempts,
      batches: [{ ...batch, status: 'executing', results: [] }],
    });
    expect(taskSteps(approved).steps[1].state).toBe('under-way');
    const declined = run({
      attempts: worked.attempts,
      batches: [{ ...batch, status: 'declined', results: [] }],
    });
    expect(taskSteps(declined).steps[1].state).toBe('not-made');
    expect(stepNote('asked')).toBe('waiting for a go-ahead');
    expect(stepNote('under-way')).toBe('being done');
  });

  it('steps this viewer may not read are counted, not listed', () => {
    const hidden = run({ attempts: [turn(1, {}, { redacted: true, toolCallCount: 3 })] });
    const story = taskSteps(hidden);
    expect(story).toEqual({ steps: [], hidden: 3 });
    expect(stepsLine(story)).toBe('3 steps');
  });

  it('a task that touched nothing says so', () => {
    expect(stepsLine(taskSteps(run()))).toBe('it used no tools');
  });
});
