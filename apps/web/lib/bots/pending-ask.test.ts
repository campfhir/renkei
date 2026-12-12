import { aboutOf, askHeading, decidedLine, pendingAskOf, type PauseCard } from './pending-ask';

const approval: PauseCard = {
  id: 'card-1',
  kind: 'approval',
  summary: 'Send the follow-up and open a ticket for the start date',
  suggestedAction: {
    actions: [
      {
        tool: 'outlook_send_mail',
        args: { to: ['grace@example.com', 'ada@example.com'], subject: 'Vendor call', body: 'Hi' },
        reason: 'The follow-up you asked for.',
      },
      {
        tool: 'jira_create_issue',
        args: { projectKey: 'OPS', issueType: 'Task', summary: 'Confirm the start date' },
        reason: 'Nobody owns the start date yet.',
      },
      { tool: 'notes_add', args: { depth: 2 }, reason: 'Keep a note.' },
    ],
  },
};

const question: PauseCard = {
  id: 'card-2',
  kind: 'question',
  summary: 'Who should chase the venue?',
  suggestedAction: {
    message: 'Who should chase the venue?',
    form: [{ kind: 'paragraph', text: 'The venue has not answered.' }],
  },
};

describe('an approval, as the person who decides it reads it', () => {
  const ask = pendingAskOf(approval, true, 'Ada Lovelace');

  it('leads with the bot’s own headline and says it needs their OK', () => {
    expect(ask).toMatchObject({ kind: 'approval', cardId: 'card-1', decider: 'you' });
    expect(ask && ask.kind === 'approval' ? ask.headline : null).toBe(
      'Send the follow-up and open a ticket for the start date'
    );
    expect(ask ? askHeading(ask) : null).toBe('Needs your OK');
  });

  it('gives one line per change, in the bot’s own words', () => {
    expect(ask && ask.kind === 'approval' ? ask.lines : []).toEqual([
      'The follow-up you asked for.',
      'Nobody owns the start date yet.',
      'Keep a note.',
    ]);
  });

  it('names a change the bot wrote nothing for by its tool and what it is about', () => {
    const silent = pendingAskOf(
      {
        ...approval,
        suggestedAction: {
          actions: [
            {
              tool: 'jira_create_issue',
              args: { projectKey: 'OPS', issueType: 'Task', summary: 'Confirm the start date' },
              reason: '',
            },
          ],
        },
      },
      true,
      'Ada Lovelace'
    );
    expect(silent && silent.kind === 'approval' ? silent.lines : []).toEqual([
      'Create issue · “Confirm the start date” · OPS · Task',
    ]);
  });

  it('keeps every change in full for Details', () => {
    expect(ask && ask.kind === 'approval' ? ask.details : []).toHaveLength(3);
  });
});

describe('an approval that is someone else’s to give', () => {
  const ask = pendingAskOf(approval, false, 'Ada Lovelace');

  it('says who it is waiting for and carries no card to decide', () => {
    expect(ask).toMatchObject({ kind: 'approval', cardId: null, decider: 'Ada Lovelace' });
    expect(ask ? askHeading(ask) : null).toBe('Waiting for Ada Lovelace to approve');
  });

  it('still says what is being asked, without the changes in full', () => {
    expect(ask && ask.kind === 'approval' ? ask.lines : []).toHaveLength(3);
    expect(ask && ask.kind === 'approval' ? ask.details : null).toEqual([]);
  });
});

describe('a question', () => {
  it('is the person’s to answer on its form', () => {
    const ask = pendingAskOf(question, true, 'Ada Lovelace');
    expect(ask).toMatchObject({ kind: 'question', cardId: 'card-2', message: question.summary });
    expect(ask && ask.kind === 'question' ? ask.form : []).toHaveLength(1);
    expect(ask ? askHeading(ask) : null).toBe('A question for you');
  });

  it('shows somebody else only what was asked and who it waits for', () => {
    const ask = pendingAskOf(question, false, 'Ada Lovelace');
    expect(ask && ask.kind === 'question' ? ask.form : null).toEqual([]);
    expect(ask ? askHeading(ask) : null).toBe('Waiting for Ada Lovelace to answer');
  });
});

it('a card of any other kind is no ask', () => {
  expect(pendingAskOf({ ...approval, kind: 'info' }, true, 'you')).toBeNull();
});

it('an email with no recipients yet is about its subject alone', () => {
  expect(aboutOf({ kind: 'email', rows: [], subject: 'Hello', body: '' })).toBe('“Hello”');
  expect(aboutOf({ kind: 'email', rows: [], subject: '', body: '' })).toBeNull();
});

it('a decision leaves a line saying what happens next', () => {
  expect(decidedLine('approve')).toBe('You approved. It is carrying this out.');
  expect(decidedLine('decline')).toBe('You declined. None of this was done.');
  expect(decidedLine('answer')).toBe('You answered. It is carrying on.');
});
