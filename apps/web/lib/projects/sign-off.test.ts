import { NOT_HANDED_IN, type DeliverableView, type MemberView } from './plan';
import {
  parseDoneWhen,
  readDoneWhen,
  sendBackRefusal,
  signerNames,
  signersOf,
  waitingOn,
} from './sign-off';

const member = (subject: string, role: MemberView['role']): MemberView => ({
  subject,
  name: subject[0]?.toUpperCase() + subject.slice(1),
  role,
  note: null,
  sponsor: false,
  botsLead: false,
});
const ada = member('ada', 'manager');
const grace = member('grace', 'product_owner');
const kat = member('kat', 'contributor');
const alan = member('alan', 'stakeholder');

function work(over: Partial<DeliverableView>): DeliverableView {
  return {
    id: 'd1',
    name: 'Welcome emails',
    ownerSubject: 'kat',
    status: 'in_progress',
    dueDate: null,
    ...NOT_HANDED_IN,
    ...over,
  };
}

describe('who signs work off', () => {
  it('the product owners do', () => {
    expect(signersOf([ada, grace, kat])).toEqual([grace]);
    expect(signerNames([ada, grace, member('hedy', 'product_owner')])).toBe('Grace or Hedy');
  });

  it('the project managers do when there is no product owner', () => {
    expect(signersOf([ada, kat, alan])).toEqual([ada]);
  });

  it('only they send work back, and only work that was handed in', () => {
    expect(sendBackRefusal([ada, grace], 'grace', { status: 'in_review' })).toBeNull();
    expect(sendBackRefusal([ada, grace], 'ada', { status: 'in_review' })).toMatch(/signs work off/);
    expect(sendBackRefusal([ada, grace], 'grace', { status: 'in_progress' })).toMatch(/handed in/);
  });
});

describe('what done looks like', () => {
  it('is a list of lines, each met or not; blanks and anything else are dropped', () => {
    expect(readDoneWhen([{ text: ' Five emails ', met: true }, { text: '' }, 'x'])).toEqual([
      { text: 'Five emails', met: true },
    ]);
    expect(readDoneWhen('nope')).toBeNull();
  });

  it('that is missing or could not be opened is an empty list', () => {
    expect(parseDoneWhen(null)).toEqual([]);
    expect(parseDoneWhen('[content unavailable]')).toEqual([]);
  });
});

describe('what is waiting on the person looking', () => {
  type Looked = Parameters<typeof waitingOn>[0];
  const project = (over: Partial<Looked> = {}): Looked => ({
    members: [ada, grace, kat, alan],
    milestones: [
      { id: 'm1', name: 'Design', dueDate: null, doneOn: null, color: null, deliverables: [] },
    ],
    sponsors: ['alan', 'grace'],
    myRole: 'contributor',
    charters: [
      {
        id: 'c1',
        version: 1,
        status: 'approved',
        text: null,
        summary: null,
        authorSubject: 'ada',
        createdAt: '2026-11-12T10:00:00.000Z',
        sentAt: null,
        decidedBy: null,
        decidedAt: null,
        note: null,
        approvedBy: [],
        override: false,
      },
    ],
    ...over,
  });
  const withWork = (deliverable: DeliverableView) =>
    project({
      milestones: [
        {
          id: 'm1',
          name: 'Design',
          dueDate: null,
          doneOn: null,
          color: null,
          deliverables: [deliverable],
        },
      ],
    });
  const kinds = (p: Looked, subject: string) => waitingOn(p, subject).map((item) => item.kind);

  it('a deliverable handed in waits on whoever signs off, and nobody else', () => {
    const handedIn = withWork(work({ status: 'in_review' }));
    expect(kinds(handedIn, 'grace')).toEqual(['to_sign_off']);
    expect(kinds(handedIn, 'ada')).toEqual([]);
    expect(kinds(handedIn, 'kat')).toEqual([]);
  });

  it('a deliverable sent back waits on its owner until it is handed in again', () => {
    const back = withWork(work({ reviewNote: 'Email 4 mentions billing' }));
    expect(kinds(back, 'kat')).toEqual(['sent_back']);
    expect(kinds(back, 'grace')).toEqual([]);
    expect(kinds(withWork(work({ reviewNote: 'x', status: 'in_review' })), 'kat')).toEqual([]);
  });

  it('a charter sent to the sponsor waits on them; one sent back, on its author', () => {
    const [inForce] = project().charters;
    if (!inForce) throw new Error('no charter');
    const waiting = project({ charters: [{ ...inForce, status: 'waiting' }] });
    expect(kinds(waiting, 'alan')).toEqual(['charter_to_approve']);
    expect(kinds(waiting, 'ada')).toEqual([]);
    const half = project({ charters: [{ ...inForce, status: 'waiting', approvedBy: ['alan'] }] });
    expect(kinds(half, 'alan')).toEqual([]);
    expect(kinds(half, 'grace')).toEqual(['charter_to_approve']);
    const back = project({ charters: [{ ...inForce, status: 'draft', note: 'Add risks' }] });
    expect(kinds(back, 'ada')).toEqual(['charter_sent_back']);
  });

  it('a project with no charter waits on whoever changes the plan', () => {
    expect(kinds(project({ charters: [], myRole: 'manager' }), 'ada')).toEqual(['no_charter']);
    expect(kinds(project({ charters: [] }), 'kat')).toEqual([]);
  });
});
