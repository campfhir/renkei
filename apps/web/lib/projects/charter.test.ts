import {
  charterHistory,
  charterInForce,
  charterRefusal,
  linesOf,
  openCharter,
  parseCharter,
  readCharterText,
  type CharterView,
} from './charter';

const ADA = 'ada';
const KAT = 'kat';
const ALAN = 'alan';

const text = { why: 'Because.', done: [], inScope: [], outOfScope: [], decides: [], risks: [] };

function version(over: Partial<CharterView> = {}): CharterView {
  return {
    id: 'c1',
    version: 1,
    status: 'draft',
    text,
    summary: null,
    authorSubject: ADA,
    createdAt: '2026-11-12T10:00:00.000Z',
    sentAt: null,
    decidedBy: null,
    decidedAt: null,
    note: null,
    ...over,
  };
}

const approved = version({
  status: 'approved',
  decidedBy: ALAN,
  decidedAt: '2026-11-14T10:00:00.000Z',
});
const project = (charters: CharterView[], sponsorSubject: string | null = ALAN) => ({
  charters,
  sponsorSubject,
});
const manager = { subject: ADA, role: 'manager' as const };
const contributor = { subject: KAT, role: 'contributor' as const };
const sponsor = { subject: ALAN, role: 'stakeholder' as const };

describe('a charter as text', () => {
  it('is read out of anything shaped like one, trimmed, with blank lines dropped', () => {
    expect(readCharterText({ why: '  Why  ', done: [' a ', '', 7, 'b'], risks: 'no' })).toEqual({
      why: 'Why',
      done: ['a', 'b'],
      inScope: [],
      outOfScope: [],
      decides: [],
      risks: [],
    });
    expect(readCharterText('nope')).toBeNull();
  });

  it('that could not be opened is nothing, not an empty charter', () => {
    expect(parseCharter('[content unavailable]')).toBeNull();
    expect(parseCharter(JSON.stringify(text))).toEqual(text);
  });

  it('a box of typed lines is a list, one item a line', () => {
    expect(linesOf('Pages\n\n  Emails  \n')).toEqual(['Pages', 'Emails']);
  });
});

describe('which version is which', () => {
  it('the charter in force is the highest approved version; a newer draft is not', () => {
    const second = version({ id: 'c2', version: 2, status: 'approved' });
    const third = version({ id: 'c3', version: 3 });
    expect(charterInForce([approved, second, third])?.id).toBe('c2');
    expect(openCharter([approved, second, third])?.id).toBe('c3');
    expect(charterInForce([version()])).toBeNull();
    expect(openCharter([approved])).toBeNull();
  });
});

describe('who may do what with the charter', () => {
  it('the first is written by whoever changes the plan', () => {
    expect(charterRefusal(manager, project([]), 'write')).toBeNull();
    expect(charterRefusal(contributor, project([]), 'write')).toMatch(/first charter/);
  });

  it('anyone on the project suggests a change to one in force', () => {
    expect(charterRefusal(contributor, project([approved]), 'write')).toBeNull();
    expect(charterRefusal(sponsor, project([approved]), 'write')).toBeNull();
  });

  it('one version is written at a time', () => {
    expect(charterRefusal(manager, project([approved, version({ version: 2 })]), 'write')).toMatch(
      /One at a time/
    );
  });

  it("a draft is its author's and the plan-changers'", () => {
    const kats = project([approved, version({ version: 2, authorSubject: KAT })]);
    expect(charterRefusal(contributor, kats, 'edit')).toBeNull();
    expect(charterRefusal(manager, kats, 'withdraw')).toBeNull();
    expect(charterRefusal(sponsor, kats, 'edit')).toMatch(/someone else/);
  });

  it('is sent only with a sponsor named and something written', () => {
    expect(charterRefusal(manager, project([version()]), 'send')).toBeNull();
    expect(charterRefusal(manager, project([version()], null), 'send')).toMatch(/sponsor/);
    const blank = version({ text: { ...text, why: '' } });
    expect(charterRefusal(manager, project([blank]), 'send')).toMatch(/Write something/);
  });

  it('once sent it is the sponsor’s: nobody edits it, and only they answer', () => {
    const waiting = project([version({ status: 'waiting' })]);
    expect(charterRefusal(manager, waiting, 'edit')).toMatch(/with the sponsor/);
    expect(charterRefusal(manager, waiting, 'approve')).toMatch(/Only the sponsor/);
    expect(charterRefusal(sponsor, waiting, 'approve')).toBeNull();
    expect(charterRefusal(sponsor, waiting, 'sendBack')).toBeNull();
  });

  it('a draft that has not been sent cannot be approved, even by the sponsor', () => {
    expect(charterRefusal(sponsor, project([version()]), 'approve')).toMatch(/not been sent/);
    expect(charterRefusal(sponsor, project([approved]), 'approve')).toMatch(/no draft/);
  });
});

describe('the history', () => {
  it('tells each version written, sent back and approved, newest first', () => {
    const history = charterHistory([
      approved,
      version({
        id: 'c2',
        version: 2,
        authorSubject: KAT,
        summary: 'Scope narrowed: billing taken out',
        createdAt: '2026-11-18T10:00:00.000Z',
        status: 'approved',
        decidedBy: ALAN,
        decidedAt: '2026-11-20T10:00:00.000Z',
      }),
    ]);
    expect(history.map((event) => `${event.what} — ${event.who}`)).toEqual([
      'Version 2 approved — alan',
      'Scope narrowed: billing taken out — kat',
      'Version 1 approved — alan',
      'Version 1 drafted — ada',
    ]);
  });

  it('says when a version is with the sponsor, and when it came back', () => {
    const sentAt = '2026-11-13T10:00:00.000Z';
    expect(charterHistory([version({ status: 'waiting', sentAt })])[0]?.what).toBe(
      'Version 1 sent to the sponsor'
    );
    const back = version({ note: 'Add risks', decidedBy: ALAN, decidedAt: sentAt });
    expect(charterHistory([back])[0]?.what).toBe('Version 1 sent back');
  });
});
