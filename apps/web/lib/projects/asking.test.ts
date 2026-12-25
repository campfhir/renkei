import {
  askBrief,
  askTitle,
  readFaq,
  canAnswerRequests,
  canKeepFiles,
  openRequests,
  readRequest,
  readRequestAnswer,
  readsAsk,
  requestsFor,
  type RequestView,
} from './asking';
import type { ProjectView } from './plan';

const MILESTONE = '11111111-1111-4111-8111-111111111111';

const request = (extra: Partial<RequestView> = {}): RequestView => ({
  id: 'r1',
  askedBy: 'hedy',
  kind: 'request',
  title: null,
  decisionId: null,
  text: 'Add a pricing page',
  status: 'open',
  answeredBy: null,
  answeredAt: null,
  note: null,
  deliverableId: null,
  askedAt: '2026-12-13T10:00:00.000Z',
  ...extra,
});

function project(extra: Partial<ProjectView> = {}): ProjectView {
  return {
    id: 'p1',
    name: 'Client portal',
    goal: 'Clients onboard themselves',
    targetDate: '2027-03-12',
    myRole: 'stakeholder',
    members: [
      { subject: 'ada', name: 'Ada', role: 'manager', note: null, sponsor: false, botsLead: false },
      {
        subject: 'hedy',
        name: 'Hedy',
        role: 'stakeholder',
        note: 'Finance',
        sponsor: true,
        botsLead: false,
      },
    ],
    bots: [
      {
        agentId: 'b1',
        name: 'Writer',
        description: null,
        broughtBy: 'ada',
        focus: 'Emails',
        enabled: true,
      },
    ],
    milestones: [
      {
        id: MILESTONE,
        name: 'Design signed off',
        dueDate: '2026-12-18',
        doneOn: null,
        color: null,
        deliverables: [
          {
            id: 'd1',
            name: 'Onboarding flow',
            ownerSubject: 'ada',
            status: 'in_review',
            dueDate: null,
            startDate: null,
            doneWhen: [],
            handedInAt: null,
            reviewedBy: null,
            reviewedAt: null,
            reviewNote: null,
            helperAgentId: null,
            blockedReason: null,
            tickets: [],
          },
          {
            id: 'd2',
            name: 'Welcome emails',
            ownerSubject: null,
            status: 'not_started',
            dueDate: '2026-12-20',
            startDate: null,
            doneWhen: [],
            handedInAt: null,
            reviewedBy: null,
            reviewedAt: null,
            reviewNote: null,
            helperAgentId: null,
            blockedReason: null,
            tickets: [],
          },
        ],
      },
    ],
    sponsors: ['hedy'],
    charterApproval: 'any',
    charters: [],
    requests: [],
    updates: [],
    files: [],
    folder: null,
    risks: [],
    faqs: [],
    decisions: [],
    decisionRule: 'majority',
    stakeholdersVote: true,
    isPublic: false,
    startedOn: '2026-12-01',
    closed: null,
    locked: null,
    ...extra,
  };
}

describe('who does what when asking', () => {
  it('lets whoever runs the plan answer requests', () => {
    expect(canAnswerRequests('manager')).toBe(true);
    expect(canAnswerRequests('product_owner')).toBe(true);
    expect(canAnswerRequests('contributor')).toBe(false);
    expect(canAnswerRequests('stakeholder')).toBe(false);
  });

  it('lets everyone but a stakeholder keep the files', () => {
    expect(canKeepFiles('contributor')).toBe(true);
    expect(canKeepFiles('stakeholder')).toBe(false);
  });

  it('shows a chat about a project to whoever asked, and to nobody else on it', () => {
    const chat = { ownerSubject: 'hedy' };
    expect(readsAsk(chat, { subject: 'hedy' })).toBe(true);
    expect(readsAsk(chat, { subject: 'ada' })).toBe(false);
  });

  it('shows the team every ask, and someone reading along only their own', () => {
    const all = [request(), request({ id: 'r2', askedBy: 'alan' })];
    expect(requestsFor(all, { subject: 'hedy', role: 'stakeholder' }).map((r) => r.id)).toEqual([
      'r1',
    ]);
    expect(requestsFor(all, { subject: 'hedy', role: 'follower' }).map((r) => r.id)).toEqual([
      'r1',
    ]);
    expect(requestsFor(all, { subject: 'grace', role: 'contributor' })).toHaveLength(2);
  });

  it('calls an ask by its title, and by its words when it has none', () => {
    expect(askTitle(request({ title: 'Pricing page' }))).toBe('Pricing page');
    expect(askTitle(request())).toBe('Add a pricing page');
  });

  it('counts the requests still waiting', () => {
    expect(openRequests([request(), request({ status: 'declined' })])).toBe(1);
  });
});

describe('what a request and its answer must say', () => {
  it('needs words', () => {
    expect(readRequest({ request: '  ' })).toEqual({
      ok: false,
      error: 'Say what you are asking for.',
    });
    expect(readRequest({ request: ' Add a pricing page ' })).toEqual({
      ok: true,
      value: { kind: 'request', title: null, text: 'Add a pricing page' },
    });
  });

  it('is a question or a request, with a title when one is given', () => {
    expect(
      readRequest({ kind: 'question', title: ' Launch date ', request: 'When do we go live?' })
    ).toEqual({
      ok: true,
      value: { kind: 'question', title: 'Launch date', text: 'When do we go live?' },
    });
  });

  it('takes one on with a name and a milestone', () => {
    expect(readRequestAnswer({ answer: 'accept', name: 'Pricing page' })).toMatchObject({
      ok: false,
    });
    expect(
      readRequestAnswer({ answer: 'accept', name: ' Pricing page ', milestoneId: MILESTONE })
    ).toEqual({
      ok: true,
      value: { kind: 'accept', name: 'Pricing page', milestoneId: MILESTONE, note: null },
    });
  });

  it('answers or declines only with a note', () => {
    expect(readRequestAnswer({ answer: 'decline' })).toEqual({
      ok: false,
      error: 'Say why, so they are not left guessing.',
    });
    expect(readRequestAnswer({ answer: 'answer', note: 'It ships in March.' })).toEqual({
      ok: true,
      value: { kind: 'answer', note: 'It ships in March.', faq: false },
    });
    expect(readRequestAnswer({ answer: 'shrug' })).toMatchObject({ ok: false });
  });

  it('keeps an answer in the FAQ when told to', () => {
    expect(readRequestAnswer({ answer: 'answer', note: 'March.', faq: true })).toEqual({
      ok: true,
      value: { kind: 'answer', note: 'March.', faq: true },
    });
  });

  it('is withdrawn, or put to a decision with or without the stakeholders', () => {
    expect(readRequestAnswer({ answer: 'withdraw' })).toEqual({
      ok: true,
      value: { kind: 'withdraw' },
    });
    expect(readRequestAnswer({ answer: 'decide' })).toEqual({
      ok: true,
      value: { kind: 'decide' },
    });
    expect(readRequestAnswer({ answer: 'decide', stakeholdersVote: false })).toEqual({
      ok: true,
      value: { kind: 'decide', stakeholdersVote: false },
    });
  });

  it('needs a question and an answer for the FAQ, and either to reword one', () => {
    expect(readFaq({ question: 'When?' }, { whole: true })).toMatchObject({ ok: false });
    expect(readFaq({ question: ' When? ', answer: ' March. ' }, { whole: true })).toEqual({
      ok: true,
      value: { question: 'When?', answer: 'March.' },
    });
    expect(readFaq({ answer: 'April.' }, { whole: false })).toMatchObject({
      ok: true,
      value: { answer: 'April.' },
    });
    expect(readFaq({}, { whole: false })).toMatchObject({ ok: false });
  });
});

describe('what the assistant is told about a project', () => {
  const asker = { subject: 'hedy', name: 'Hedy' };

  it('holds the goal, the people, the bots and the plan as they stand', () => {
    const brief = askBrief(project(), asker);
    expect(brief).toContain('This chat is about the project "Client portal".');
    expect(brief).toContain('You are talking with Hedy, who is on the project as stakeholder.');
    expect(brief).toContain('Goal: Clients onboard themselves');
    expect(brief).toContain('- Hedy: Stakeholder, sponsor (Finance)');
    expect(brief).toContain('- Writer, working for Ada: Emails');
    expect(brief).toContain('- Design signed off (due 2026-12-18)');
    expect(brief).toContain('  - Welcome emails: Not started, nobody yet, due 2026-12-20');
    expect(brief).toContain('Charter: none approved yet.');
  });

  it('tells a stakeholder’s assistant to send requests, never to hand out work', () => {
    expect(askBrief(project(), asker)).toContain('does not hand out or change work');
    expect(askBrief(project({ myRole: 'manager' }), asker)).not.toContain(
      'does not hand out or change work'
    );
  });

  it('lists the requests and files it can speak to', () => {
    const brief = askBrief(
      project({
        requests: [request({ status: 'declined', note: 'Out of scope.' })],
        files: [
          {
            id: 'f1',
            filename: 'Brief.pdf',
            contentType: 'application/pdf',
            sizeBytes: 10,
            addedBy: 'ada',
            addedAt: '2026-12-13T10:00:00.000Z',
            keptIn: 'renkei',
            href: '/api/chat/attachments/f1',
            move: null,
            title: null,
            description: null,
            tags: [],
            describing: false,
          },
        ],
      }),
      asker
    );
    expect(brief).toContain('- Request from Hedy: Add a pricing page (declined: Out of scope.)');
    expect(brief).toContain('- Brief.pdf');
  });

  it('gives the latest update posted, never a draft', () => {
    const update = {
      id: 'u1',
      status: 'posted' as const,
      text: 'A week behind on design.',
      periodStart: '2026-12-07',
      periodEnd: '2026-12-13',
      draftedBy: 'ada',
      draftedByBot: null,
      postedBy: 'ada',
      postedAt: '2026-12-13T10:00:00.000Z',
      editedAt: null,
      createdAt: '2026-12-13T09:00:00.000Z',
    };
    const brief = askBrief(
      project({
        updates: [{ ...update, id: 'u2', status: 'draft', text: 'Not for anyone yet.' }, update],
      }),
      asker
    );
    expect(brief).toContain('A week behind on design.');
    expect(brief).not.toContain('Not for anyone yet.');
  });

  it('gives the charter in force', () => {
    const brief = askBrief(
      project({
        charters: [
          {
            id: 'c1',
            version: 2,
            status: 'approved',
            text: {
              why: 'Onboarding takes weeks.',
              done: ['Ten clients onboarded'],
              inScope: [],
              outOfScope: ['Billing'],
              decides: [],
              risks: [],
            },
            summary: null,
            authorSubject: 'ada',
            createdAt: '2026-12-01T10:00:00.000Z',
            sentAt: null,
            decidedBy: 'hedy',
            decidedAt: null,
            note: null,
            approvedBy: ['hedy'],
            override: false,
          },
        ],
      }),
      asker
    );
    expect(brief).toContain('Charter (version 2, approved):');
    expect(brief).toContain('Why: Onboarding takes weeks.');
    expect(brief).toContain('- Billing');
  });
});
