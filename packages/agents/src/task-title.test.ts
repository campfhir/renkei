import { TASK_TITLE_MAX_CHARS, cleanTaskTitle, taskTitleOf } from './task-title';

describe('cleanTaskTitle', () => {
  it('keeps a short line as it is', () => {
    expect(cleanTaskTitle('Reply to Acme about the invoice')).toBe(
      'Reply to Acme about the invoice'
    );
  });

  it('takes the first line that says something, on one line', () => {
    expect(cleanTaskTitle('\n  \n  Chase   the\tinvoice  \nIt was due on Friday.')).toBe(
      'Chase the invoice'
    );
  });

  it('is nothing for an empty text or something that is not text', () => {
    expect(cleanTaskTitle('')).toBeNull();
    expect(cleanTaskTitle(' \n\t ')).toBeNull();
    expect(cleanTaskTitle(undefined)).toBeNull();
    expect(cleanTaskTitle(42)).toBeNull();
    expect(cleanTaskTitle({ title: 'no' })).toBeNull();
  });

  it('keeps a line of exactly the longest length whole', () => {
    const line = 'a'.repeat(TASK_TITLE_MAX_CHARS);
    expect(cleanTaskTitle(line)).toBe(line);
  });

  it('cuts a long line at a word and ends it with "…"', () => {
    const long =
      'Please look through every open ticket in the support queue and write a summary of the ones that are waiting on us';
    const title = cleanTaskTitle(long);
    expect(title).toBe(
      'Please look through every open ticket in the support queue and write a summary…'
    );
    expect(title?.length).toBeLessThanOrEqual(TASK_TITLE_MAX_CHARS);
  });

  it('leaves no comma or dash hanging before the "…"', () => {
    const long = `${'word '.repeat(15)}end, ${'x'.repeat(30)}`;
    expect(cleanTaskTitle(long)).toBe(`${'word '.repeat(15)}end…`);
  });

  it('cuts one very long word where the room ends', () => {
    const title = cleanTaskTitle('x'.repeat(200));
    expect(title).toBe(`${'x'.repeat(TASK_TITLE_MAX_CHARS - 1)}…`);
  });
});

describe('taskTitleOf', () => {
  it('names a task asked in a chat by the first line of what was asked', () => {
    expect(
      taskTitleOf({
        triggerKind: 'chat',
        initialState: {
          message: 'Find the Acme contract\nand tell me when it renews.',
          from: 'Ada Lovelace (ada@example.com)',
          chat: 'Renewals',
        },
      })
    ).toBe('Find the Acme contract');
  });

  it('names a task handed over by another bot by the task it was handed', () => {
    expect(
      taskTitleOf({
        triggerKind: 'agent',
        initialState: { task: 'Book a room for Thursday', handedBy: 'Scheduler' },
      })
    ).toBe('Book a room for Thursday');
  });

  it('does not name a chained task by the other bot’s summary', () => {
    expect(
      taskTitleOf({
        triggerKind: 'agent',
        initialState: { parentSummary: 'The bot “Intake” finished successfully.' },
      })
    ).toBeNull();
  });

  it('names an email’s task by its subject', () => {
    expect(
      taskTitleOf({
        triggerKind: 'event',
        initialState: {
          subject: 'RE: Invoice 1042',
          body: 'Hello, the invoice…',
          from: 'billing@customer.example',
          messageId: 'AAMk',
        },
      })
    ).toBe('RE: Invoice 1042');
  });

  it('names a meeting’s task by its topic', () => {
    expect(
      taskTitleOf({
        triggerKind: 'event',
        initialState: {
          meetingId: '812',
          topic: 'Weekly planning',
          hostEmail: 'ada@example.com',
          transcriptPreview: 'Welcome everyone',
        },
      })
    ).toBe('Weekly planning');
  });

  it('names another event by a title or name its payload carries, else not at all', () => {
    expect(taskTitleOf({ triggerKind: 'event', initialState: { name: 'Nightly OCR' } })).toBe(
      'Nightly OCR'
    );
    expect(
      taskTitleOf({ triggerKind: 'event', initialState: { text: 'hello', roomId: 'r1' } })
    ).toBeNull();
  });

  it('names an API call’s task by a title, subject or name in its body', () => {
    expect(
      taskTitleOf({ triggerKind: 'api', initialState: { name: 'n', subject: 's', title: 't' } })
    ).toBe('t');
    expect(taskTitleOf({ triggerKind: 'api', initialState: { name: 'n', subject: 's' } })).toBe(
      's'
    );
    expect(taskTitleOf({ triggerKind: 'api', initialState: { title: 7, name: ' Order 9 ' } })).toBe(
      'Order 9'
    );
    expect(taskTitleOf({ triggerKind: 'api', initialState: { order: 9 } })).toBeNull();
  });

  it('leaves a task started by hand or by a schedule unnamed', () => {
    expect(taskTitleOf({ triggerKind: 'manual', initialState: { title: 'x' } })).toBeNull();
    expect(
      taskTitleOf({
        triggerKind: 'schedule',
        initialState: { scheduledFor: '2026-01-01T09:00:00Z', timezone: 'UTC' },
      })
    ).toBeNull();
  });

  it('is nothing when the task was started with nothing', () => {
    expect(taskTitleOf({ triggerKind: 'chat' })).toBeNull();
    expect(taskTitleOf({ triggerKind: 'event', initialState: null })).toBeNull();
    expect(taskTitleOf({ triggerKind: 'event', initialState: ['subject'] })).toBeNull();
  });
});
