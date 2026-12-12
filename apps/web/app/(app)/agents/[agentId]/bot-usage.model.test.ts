import {
  calendarDays,
  failedHint,
  othersLine,
  usedByRows,
  type AskerCount,
} from './bot-usage.model';

function count(over: Partial<AskerCount>): AskerCount {
  return {
    askedBySubject: null,
    askedByAgentId: null,
    triggerKind: null,
    tasks: 1,
    failures: 0,
    inputTokens: 100,
    outputTokens: 10,
    lastAt: '2026-03-17T12:00:00.000Z',
    ...over,
  };
}

const NAMES = { people: { ann: 'Ann Lee', bob: 'bob@example.com' }, bots: { b1: 'Sorter' } };
const OWNER = { subject: 'ann', isOwner: true };

describe('who used a bot', () => {
  const counts = [
    count({ askedBySubject: 'bob', tasks: 4, failures: 1 }),
    count({ askedBySubject: 'ann', tasks: 2 }),
    count({ askedByAgentId: 'b1' }),
    count({ triggerKind: 'event', tasks: 9 }),
    count({ triggerKind: 'schedule' }),
  ];

  it('gives its owner a row per person, per bot and per way it started unasked', () => {
    expect(usedByRows(counts, NAMES, OWNER).map((row) => [row.who, row.how, row.tasks])).toEqual([
      ['bob@example.com', 'Asked it', 4],
      ['You', 'Asked it', 2],
      ['Sorter', 'Handed it a task', 1],
      ['Nobody asked', 'From something it watches', 9],
      ['Nobody asked', 'On its schedule', 1],
    ]);
  });

  it('adds a row’s tokens in and out together', () => {
    expect(usedByRows(counts, NAMES, OWNER)[0]?.tokens).toBe(110);
  });

  it('shows a colleague it was shared with their own asks and nobody else’s', () => {
    const rows = usedByRows(counts, NAMES, { subject: 'bob', isOwner: false });
    expect(rows.map((row) => row.who)).toEqual(['You']);
    expect(rows[0]?.tasks).toBe(4);
  });

  it('says so when a person or a bot has no name left', () => {
    const rows = usedByRows(
      [count({ askedBySubject: 'gone' }), count({ askedByAgentId: 'b9' })],
      NAMES,
      OWNER
    );
    expect(rows.map((row) => row.who)).toEqual([
      'Someone who has not signed in since',
      'A bot that is gone',
    ]);
  });

  it('gives every row a key of its own', () => {
    const keys = usedByRows(counts, NAMES, OWNER).map((row) => row.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('tells the owner how many other people asked it', () => {
    const rows = usedByRows(counts, NAMES, OWNER);
    expect(othersLine(rows, OWNER)).toBe('One other person asked it in this period.');
    expect(othersLine(usedByRows([counts[1]!], NAMES, OWNER), OWNER)).toBe(
      'Nobody else asked it in this period.'
    );
    const three = usedByRows(
      [
        count({ askedBySubject: 'bob' }),
        count({ askedBySubject: 'cy' }),
        count({ askedBySubject: 'di' }),
      ],
      NAMES,
      OWNER
    );
    expect(othersLine(three, OWNER)).toBe('3 other people asked it in this period.');
  });

  it('tells a colleague nothing about other people', () => {
    const viewer = { subject: 'bob', isOwner: false };
    expect(othersLine(usedByRows(counts, NAMES, viewer), viewer)).toBeNull();
  });
});

describe('a bot’s active days', () => {
  it('counts everything it spent as bot tokens', () => {
    const [day] = calendarDays([
      {
        day: '2026-03-17',
        inputTokens: 5,
        outputTokens: 2,
        runs: 3,
        failures: 1,
        toolCalls: 4,
        toolErrors: 0,
      },
    ]);
    expect(day).toMatchObject({
      day: '2026-03-17',
      agentInputTokens: 5,
      agentOutputTokens: 2,
      chatInputTokens: 0,
      runs: 3,
      toolCalls: 4,
    });
  });
});

describe('the line under a count', () => {
  it('says how many failed, that none did, or nothing', () => {
    expect(failedHint(3, 25)).toBe('3 failed (12%)');
    expect(failedHint(0, 25)).toBe('none failed');
    expect(failedHint(0, 0)).toBeUndefined();
  });
});
