/**
 * The project tools' contract: a person, or a bot they brought into the
 * project, does there what that person may; a bot that was not brought
 * in sees nothing; a bot changes only the work handed to it unless its
 * person changes the plan; and signing off is not something
 * project_deliverable_update can do. Run against a database of the
 * test's own, with the project key stood in for (text is kept as given)
 * and no bot actually started.
 */

// The ceiling a person's roles put on projects and spaces is its own test (lib/ceilings.db.test.ts).
jest.mock('@/lib/held', () => ({ heldBy: async () => ['*'] }));

import type { McpServer } from '@modelcontextprotocol/server';
import { PROJECT_PERSON_TOOLS, PROJECT_TOOLS } from '@renkei/agents';
import { useTestDataStore } from '@renkei/db/testing';
import { registerProjectTools } from './index';
import type { MCPToolContext } from '../common';

const asked: { agentId: string; subject: string; task: string }[] = [];

jest.mock('@/lib/projects/project-keys', () => ({
  projectCipher: () =>
    Promise.resolve({
      keyId: null,
      unavailable: null,
      seal: (text: string) => ({ ok: true, val: text }),
      open: (stored: string) => stored,
    }),
  lockedReason: () => null,
  createProjectKey: () => Promise.resolve(undefined),
  shareProjectKey: () => Promise.resolve(undefined),
  revokeProjectKey: () => Promise.resolve(undefined),
  deleteProjectKey: () => Promise.resolve(undefined),
}));
jest.mock('@/lib/projects/notify', () => ({ notifyProject: () => undefined }));
jest.mock('@/lib/projects/bot-work', () => ({
  loadBotWork: () => Promise.resolve([]),
  askProjectBot: (input: { agentId: string; subject: string; task: string }) => {
    asked.push({ agentId: input.agentId, subject: input.subject, task: input.task });
    return Promise.resolve({ ok: true, runId: 'run' });
  },
}));

type Handler = (args: Record<string, unknown>) => Promise<{
  content: { type: string; text?: string }[];
  isError?: boolean;
}>;

const ADA = 'auth0|ada';
const KAT = 'auth0|kat';
const SUE = 'auth0|sue';
const agent = (n: number) => `00000000-0000-4000-8000-0000000000a${n}`;
const WRITER = agent(1);
const PLANNER = agent(2);
const STRANGER = agent(3);
const READER = agent(4);

const db = useTestDataStore();

function tools(context: Partial<MCPToolContext>): Map<string, Handler> {
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => {
      handlers.set(name, handler);
    },
  };
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  registerProjectTools(server as unknown as McpServer, {
    accountId: 'account-1',
    siteUrl: '',
    apiBaseUrl: '',
    jiraAuth: null,
    maxJqlResults: 100,
    ...context,
  });
  return handlers;
}

const as = (subject: string, agentId?: string) =>
  tools({ subject, ...(agentId ? { agent: { agentId } } : {}) });

async function call(
  handlers: Map<string, Handler>,
  name: string,
  args: Record<string, unknown>
): Promise<{ text: string; isError: boolean }> {
  const handler = handlers.get(name);
  if (!handler) throw new Error(`${name} was not registered`);
  const result = await handler(args);
  return { text: result.content[0]?.text ?? '', isError: result.isError === true };
}

/** A project run by Ada, with Kat doing the work and Sue watching; Kat's and Ada's bots are on it. */
async function portal(): Promise<{ projectId: string; emails: string; flow: string }> {
  asked.length = 0;
  const bot = (id: string, owner: string, name: string) => ({
    id,
    name,
    owner_subject: owner,
    enabled: true,
  });
  await db.seed({
    agents: [
      bot(WRITER, KAT, 'Writer'),
      bot(READER, KAT, 'Reader'),
      bot(PLANNER, ADA, 'Planner'),
      bot(STRANGER, KAT, 'Stranger'),
    ],
  });
  const projectId = await db.store.projects.create({
    ownerSubject: ADA,
    name: 'Client portal',
    goal: null,
    targetDate: null,
    members: [
      { subject: ADA, role: 'manager', note: null },
      { subject: KAT, role: 'contributor', note: null },
      { subject: SUE, role: 'stakeholder', note: null },
    ],
    milestones: [
      {
        name: 'Design',
        dueDate: null,
        deliverables: [
          { name: 'Welcome emails', ownerSubject: KAT, dueDate: null },
          { name: 'Onboarding flow', ownerSubject: KAT, dueDate: null },
        ],
      },
    ],
  });
  await db.store.projects.addBot(projectId, WRITER, KAT, 'Emails');
  await db.store.projects.addBot(projectId, PLANNER, ADA);
  const [emails, flow] = await db.store.projects.listDeliverables([projectId]);
  await db.store.projects.updateDeliverable(projectId, emails.id, { helperAgentId: WRITER });
  return { projectId, emails: emails.id, flow: flow.id };
}

const statusOf = async (projectId: string, id: string) =>
  (await db.store.projects.listDeliverables([projectId])).find((row) => row.id === id)?.status;

it('registers exactly the tools the run engine knows: a run’s, and a person’s alone', () => {
  expect([...as(ADA).keys()].sort()).toEqual([...PROJECT_TOOLS, ...PROJECT_PERSON_TOOLS].sort());
});

describe('who sees a project', () => {
  it('a person sees the projects they are on; a bot only the ones it was brought into', async () => {
    const { projectId } = await portal();
    const mine = await call(as(KAT), 'project_list', {});
    expect(JSON.parse(mine.text)).toMatchObject([{ projectId, role: 'Contributor' }]);
    expect(JSON.parse((await call(as(KAT, WRITER), 'project_list', {})).text)).toHaveLength(1);
    expect(JSON.parse((await call(as(KAT, STRANGER), 'project_list', {})).text)).toEqual([]);
  });

  it('a bot that was not brought in reads nothing of it, whoever owns it', async () => {
    const { projectId } = await portal();
    const refused = await call(as(KAT, STRANGER), 'project_read', { projectId });
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toMatch(/not been brought into that project/);
    // Nor does someone else's bot pass as its person's.
    expect((await call(as(KAT, PLANNER), 'project_read', { projectId })).isError).toBe(true);
  });

  it('the plan reads with ids to act on, and names the bot on each piece of work', async () => {
    const { projectId, emails } = await portal();
    const plan = JSON.parse((await call(as(KAT, WRITER), 'project_read', { projectId })).text);
    expect(plan.milestones[0].deliverables[0]).toMatchObject({
      deliverableId: emails,
      name: 'Welcome emails',
      ownerSubject: KAT,
      status: 'not_started',
      bot: 'Writer',
    });
    expect(plan.bots).toContainEqual({
      agentId: WRITER,
      name: 'Writer',
      worksFor: KAT,
      thereFor: 'Emails',
    });
  });
});

describe('a bot doing its person’s work', () => {
  it('moves the deliverable handed to it along and hands it in', async () => {
    const { projectId, emails } = await portal();
    const writer = as(KAT, WRITER);
    const update = (change: Record<string, unknown>) =>
      call(writer, 'project_deliverable_update', { projectId, deliverableId: emails, ...change });
    expect((await update({ status: 'in_progress' })).isError).toBe(false);
    expect(
      (await update({ doneWhen: [{ text: 'Three drafted', met: true }], status: 'in_review' }))
        .isError
    ).toBe(false);
    expect(await statusOf(projectId, emails)).toBe('in_review');
  });

  it('leaves alone work that was not handed to it, even its own person’s', async () => {
    const { projectId, flow } = await portal();
    const refused = await call(as(KAT, WRITER), 'project_deliverable_update', {
      projectId,
      deliverableId: flow,
      status: 'in_progress',
    });
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toMatch(/not handed to you/);
    expect(await statusOf(projectId, flow)).toBe('not_started');
  });

  it('ties the deliverable handed to it to a ticket and takes it off again, and no other’s', async () => {
    const { projectId, emails, flow } = await portal();
    const writer = as(KAT, WRITER);
    const ticket = (deliverableId: string, more: Record<string, unknown>) =>
      call(writer, 'project_deliverable_ticket', { projectId, deliverableId, ...more });
    const keys = async () =>
      (await db.store.projects.listTickets([projectId])).map((row) => [row.deliverableId, row.key]);

    const tied = await ticket(emails, { ticket: 'https://acme.atlassian.net/browse/eng-789' });
    expect(tied).toMatchObject({ isError: false, text: 'ENG-789 is now on the deliverable.' });
    expect((await ticket(emails, { ticket: 'ENG-789' })).text).toMatch(/already/);
    expect((await ticket(flow, { ticket: 'ENG-790' })).text).toMatch(/not handed to you/);
    expect(await keys()).toEqual([[emails, 'ENG-789']]);

    expect((await ticket(emails, { ticket: 'eng-789', remove: true })).isError).toBe(false);
    expect(await keys()).toEqual([]);
  });

  it('cannot change the plan when its person cannot', async () => {
    const { projectId } = await portal();
    const refused = await call(as(KAT, WRITER), 'project_milestone_save', {
      projectId,
      name: 'Launch',
    });
    expect(refused.text).toMatch(/Only the project manager and product owner/);
  });
});

describe('a project manager’s bot', () => {
  it('changes the plan: a milestone, a deliverable given to a person, a date', async () => {
    const { projectId, flow } = await portal();
    const planner = as(ADA, PLANNER);
    const added = await call(planner, 'project_milestone_save', { projectId, name: 'Launch' });
    const milestoneId = added.text.replace('Milestone added. milestoneId: ', '');
    const deliverable = await call(planner, 'project_deliverable_add', {
      projectId,
      milestoneId,
      name: 'Go-live checklist',
      ownerSubject: KAT,
    });
    expect(deliverable.isError).toBe(false);
    expect(
      (
        await call(planner, 'project_deliverable_update', {
          projectId,
          deliverableId: flow,
          dueDate: '2031-03-12',
        })
      ).isError
    ).toBe(false);
    const rows = await db.store.projects.listDeliverables([projectId]);
    expect(rows.map((row) => `${row.name}: ${row.ownerSubject} ${row.dueDate}`).sort()).toEqual([
      'Go-live checklist: auth0|kat null',
      'Onboarding flow: auth0|kat 2031-03-12',
      'Welcome emails: auth0|kat null',
    ]);
  });

  it('gives work to a person, never to a stakeholder', async () => {
    const { projectId, flow } = await portal();
    const refused = await call(as(ADA, PLANNER), 'project_deliverable_update', {
      projectId,
      deliverableId: flow,
      ownerSubject: SUE,
    });
    expect(refused.text).toMatch(/read the work but do not do it/);
  });
});

describe('what is a person’s to decide', () => {
  it('is not something moving a deliverable along can do', async () => {
    const { projectId, emails } = await portal();
    await db.store.projects.updateDeliverable(projectId, emails, { status: 'in_review' });
    // Ada signs off here (there is no product owner), and so could her bot — but not this way.
    const handler = as(ADA, PLANNER).get('project_deliverable_update');
    const smuggled = await handler?.({ projectId, deliverableId: emails, status: 'done' });
    expect(smuggled?.isError).toBe(true);
    expect(await statusOf(projectId, emails)).toBe('in_review');
  });

  it('goes through its own tool, as the person who signs off', async () => {
    const { projectId, emails } = await portal();
    await db.store.projects.updateDeliverable(projectId, emails, { status: 'in_review' });
    const notHers = await call(as(KAT, WRITER), 'project_deliverable_sign_off', {
      projectId,
      deliverableId: emails,
      decision: 'sign_off',
    });
    expect(notHers.isError).toBe(true);
    const signed = await call(as(ADA, PLANNER), 'project_deliverable_sign_off', {
      projectId,
      deliverableId: emails,
      decision: 'sign_off',
    });
    expect(signed).toEqual({ text: 'Signed off.', isError: false });
    expect(await statusOf(projectId, emails)).toBe('done');
  });

  it('work sent back goes to the bot that did it, with the note', async () => {
    const { projectId, emails } = await portal();
    await db.store.projects.updateDeliverable(projectId, emails, { status: 'in_review' });
    await call(as(ADA), 'project_deliverable_sign_off', {
      projectId,
      deliverableId: emails,
      decision: 'send_back',
      note: 'Email 2 mentions billing.',
    });
    expect(await statusOf(projectId, emails)).toBe('in_progress');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ agentId: WRITER, subject: KAT });
    expect(asked[0].task).toContain('Email 2 mentions billing.');
  });
});

describe('bots taking the lead', () => {
  it('work given to a person with the rule on goes straight to their bot, which starts', async () => {
    const { projectId } = await portal();
    await db.store.projects.setBotsLead(projectId, KAT, true);
    const [milestone] = await db.store.projects.listMilestones([projectId]);
    const added = await call(as(ADA), 'project_deliverable_add', {
      projectId,
      milestoneId: milestone.id,
      name: 'Reminder emails',
      ownerSubject: KAT,
    });
    const deliverableId = added.text.replace('Deliverable added. deliverableId: ', '');
    const row = (await db.store.projects.listDeliverables([projectId])).find(
      (item) => item.id === deliverableId
    );
    expect(row).toMatchObject({ ownerSubject: KAT, helperAgentId: WRITER });
    expect(asked).toEqual([
      { agentId: WRITER, subject: KAT, task: expect.stringContaining('Take this on.') },
    ]);
  });

  it('with the rule off the work waits for its person', async () => {
    const { projectId } = await portal();
    const [milestone] = await db.store.projects.listMilestones([projectId]);
    await call(as(ADA), 'project_deliverable_add', {
      projectId,
      milestoneId: milestone.id,
      name: 'Reminder emails',
      ownerSubject: KAT,
    });
    expect(asked).toEqual([]);
  });
});

describe('starting a project from a chat', () => {
  const people = async () => {
    await db.store.identities.upsert({
      subject: KAT,
      email: 'kat@example.com',
      displayName: 'Kat',
      idpGroups: [],
    });
  };

  it('makes the person its project manager, with the people and the first plan they named', async () => {
    await people();
    const started = await call(as(ADA), 'project_create', {
      name: 'Billing revamp',
      goal: 'One invoice a month',
      targetDate: '2031-06-30',
      people: [{ email: 'kat@example.com', role: 'contributor' }],
      milestones: [{ name: 'Design', dueDate: '2031-03-01', deliverables: ['Invoice layout'] }],
    });
    expect(started.isError).toBe(false);
    const projectId = /projectId: ([0-9a-f-]{36})/.exec(started.text)?.[1] ?? '';
    const read = JSON.parse((await call(as(ADA), 'project_read', { projectId })).text);
    expect(read).toMatchObject({
      name: 'Billing revamp',
      goal: 'One invoice a month',
      targetDate: '2031-06-30',
      yourRole: 'Project manager',
      milestones: [
        { name: 'Design', dueDate: '2031-03-01', deliverables: [{ name: 'Invoice layout' }] },
      ],
    });
    expect(read.people.map((person: { role: string }) => person.role).sort()).toEqual([
      'Contributor',
      'Project manager',
    ]);
  });

  it('starts nothing when someone named is not in the organization', async () => {
    const before = (await db.store.projects.listForMember(ADA)).length;
    const refused = await call(as(ADA), 'project_create', {
      name: 'Billing revamp',
      people: [{ email: 'nobody@example.com', role: 'contributor' }],
    });
    expect(refused).toMatchObject({
      isError: true,
      text: expect.stringMatching(/nobody@example.com/),
    });
    expect((await db.store.projects.listForMember(ADA)).length).toBe(before);
  });

  it('is never a bot’s to do', async () => {
    const refused = await call(as(ADA, PLANNER), 'project_create', { name: 'Billing revamp' });
    expect(refused).toMatchObject({ isError: true, text: expect.stringMatching(/Only a person/) });
  });
});

describe('changing the project’s own timeline', () => {
  it('the project manager, or their bot, moves the target date and renames it', async () => {
    const { projectId } = await portal();
    const moved = await call(as(ADA, PLANNER), 'project_change', {
      projectId,
      targetDate: '2031-09-30',
      name: 'Client portal v2',
    });
    expect(moved).toEqual({ isError: false, text: 'Project updated.' });
    const read = JSON.parse((await call(as(ADA), 'project_read', { projectId })).text);
    expect(read).toMatchObject({ name: 'Client portal v2', targetDate: '2031-09-30' });
    await call(as(ADA), 'project_change', { projectId, targetDate: null });
    expect(JSON.parse((await call(as(ADA), 'project_read', { projectId })).text).targetDate).toBe(
      null
    );
  });

  it('a contributor, or their bot, cannot', async () => {
    const { projectId } = await portal();
    for (const caller of [as(KAT), as(KAT, WRITER)]) {
      const refused = await call(caller, 'project_change', { projectId, targetDate: '2031-09-30' });
      expect(refused.text).toMatch(/Only the project manager and product owner/);
    }
  });

  it('says so when nothing is to change', async () => {
    const { projectId } = await portal();
    expect((await call(as(ADA), 'project_change', { projectId })).text).toMatch(
      /Nothing to change/
    );
  });
});

describe('a chat does what its person may do on the project’s pages', () => {
  const people = async () => {
    for (const [subject, email] of [
      [KAT, 'kat@example.com'],
      [SUE, 'sue@example.com'],
      ['auth0|lin', 'lin@example.com'],
    ])
      await db.store.identities.upsert({ subject, email, displayName: null, idpGroups: [] });
  };

  it('a stakeholder reads the project, asks for something, suggests nothing they may not, and may leave', async () => {
    const { projectId } = await portal();
    await people();
    const read = JSON.parse((await call(as(SUE), 'project_read', { projectId })).text);
    expect(read.yourRole).toBe('Stakeholder');
    const sent = await call(as(SUE), 'project_request_send', {
      projectId,
      request: 'A pricing page, please',
    });
    expect(sent.isError).toBe(false);
    const [milestone] = await db.store.projects.listMilestones([projectId]);
    for (const [tool, args] of [
      ['project_milestone_remove', { milestoneId: milestone.id }],
      ['project_change', { targetDate: '2031-01-01' }],
      ['project_member_save', { person: 'lin@example.com', role: 'contributor' }],
      ['project_update_discard', {}],
    ] as const) {
      expect((await call(as(SUE), tool, { projectId, ...args })).isError).toBe(true);
    }
    const left = await call(as(SUE), 'project_member_remove', {
      projectId,
      person: 'sue@example.com',
    });
    expect(left.isError).toBe(false);
    expect((await call(as(SUE), 'project_read', { projectId })).text).toMatch(/not on it/);
  });

  it('the project manager answers a request by taking it on as a deliverable', async () => {
    const { projectId } = await portal();
    await call(as(SUE), 'project_request_send', { projectId, request: 'A pricing page' });
    const read = JSON.parse((await call(as(ADA), 'project_read', { projectId })).text);
    const [request] = read.asks;
    expect(request).toMatchObject({ kind: 'request', text: 'A pricing page', status: 'open' });
    const taken = await call(as(ADA), 'project_request_answer', {
      projectId,
      requestId: request.requestId,
      answer: 'take_on',
      name: 'Pricing page',
      milestoneId: read.milestones[0].milestoneId,
    });
    expect(taken.text).toMatch(/^Taken on\. deliverableId: /);
    expect(
      (await db.store.projects.listDeliverables([projectId])).map((row) => row.name).sort()
    ).toEqual(['Onboarding flow', 'Pricing page', 'Welcome emails']);
  });

  it('an ask is put to a decision, voted on, and accepted against the vote only with a note', async () => {
    const { projectId } = await portal();
    await people();
    await call(as(SUE), 'project_request_send', {
      projectId,
      kind: 'request',
      title: 'Pricing page',
      request: 'Clients keep asking what it costs.',
    });
    const before = JSON.parse((await call(as(ADA), 'project_read', { projectId })).text);
    const put = await call(as(ADA), 'project_request_answer', {
      projectId,
      requestId: before.asks[0].requestId,
      answer: 'decide',
    });
    expect(put.text).toMatch(/^Put to a decision/);
    const decisionId = put.text.split('decisionId: ')[1];

    // The contributor's vote is counted; the stakeholder's stands beside it.
    expect(
      (await call(as(KAT), 'project_decision', { projectId, decisionId, vote: 'for' })).text
    ).toBe('Voted.');
    await call(as(SUE), 'project_decision', { projectId, decisionId, vote: 'against' });
    const voted = JSON.parse((await call(as(ADA), 'project_read', { projectId })).text);
    expect(voted.decisions[0]).toMatchObject({
      title: 'Pricing page',
      status: 'open',
      rule: 'majority',
      team: '1 for · 0 against · 0 abstained · 1 not yet',
      stakeholders: '0 for · 1 against · 0 abstained',
      ruleMet: false,
    });
    expect(voted.asks[0].decisionId).toBe(decisionId);

    // Neither the contributor nor the stakeholder records how it ended.
    for (const subject of [KAT, SUE])
      expect(
        (await call(as(subject), 'project_decision', { projectId, decisionId, outcome: 'accept' }))
          .isError
      ).toBe(true);
    // One of two is no majority: the manager says why, or it is refused.
    const bare = await call(as(ADA), 'project_decision', {
      projectId,
      decisionId,
      outcome: 'accept',
    });
    expect(bare.isError).toBe(true);
    const accepted = await call(as(ADA), 'project_decision', {
      projectId,
      decisionId,
      outcome: 'accept',
      overrideNote: 'The sponsor agreed on a call.',
      name: 'Pricing page',
      milestoneId: before.milestones[0].milestoneId,
    });
    expect(accepted.text).toMatch(/^Recorded\. deliverableId: /);
    const after = JSON.parse((await call(as(SUE), 'project_read', { projectId })).text);
    expect(after.decisions[0]).toMatchObject({
      status: 'accepted',
      acceptedAgainstTheVoteBecause: 'The sponsor agreed on a call.',
    });
    // The decision answered the ask, which became the deliverable.
    expect(after.asks[0]).toMatchObject({ status: 'accepted' });
    expect(after.asks[0].deliverableId).toBeTruthy();
    // Decided, it takes no more votes.
    expect(
      (await call(as(KAT), 'project_decision', { projectId, decisionId, vote: 'against' })).isError
    ).toBe(true);
  });

  it('an answer is kept in the FAQ; a follower reads it, asks, and does not vote', async () => {
    const { projectId } = await portal();
    await people();
    await call(as(SUE), 'project_request_send', {
      projectId,
      kind: 'question',
      title: 'When do we launch?',
      request: 'Finance needs the date.',
    });
    const read = JSON.parse((await call(as(ADA), 'project_read', { projectId })).text);
    await call(as(ADA), 'project_request_answer', {
      projectId,
      requestId: read.asks[0].requestId,
      answer: 'answer',
      note: 'The twelfth of March.',
      faq: true,
    });
    await call(as(ADA), 'project_member_save', {
      projectId,
      person: 'lin@example.com',
      role: 'follower',
    });
    const LIN = 'auth0|lin';
    const hers = JSON.parse((await call(as(LIN), 'project_read', { projectId })).text);
    expect(hers.yourRole).toBe('Follower');
    expect(hers.faq).toEqual([{ question: 'When do we launch?', answer: 'The twelfth of March.' }]);
    // Someone else's ask is not a follower's to read.
    expect(hers.asks).toEqual([]);
    expect(
      (await call(as(LIN), 'project_request_send', { projectId, request: 'A status page' })).isError
    ).toBe(false);
    const raised = await call(as(KAT), 'project_decision', { projectId, title: 'Ship in March' });
    const decisionId = raised.text.split('decisionId: ')[1];
    const vote = await call(as(LIN), 'project_decision', { projectId, decisionId, vote: 'for' });
    expect(vote).toEqual({
      isError: true,
      text: 'Followers read decisions and do not vote on them.',
    });
    // Whoever asked takes their own ask back.
    const mine = JSON.parse((await call(as(LIN), 'project_read', { projectId })).text);
    const withdrawn = await call(as(LIN), 'project_request_answer', {
      projectId,
      requestId: mine.asks[0].requestId,
      answer: 'withdraw',
    });
    expect(withdrawn.text).toBe('Withdrawn.');
  });

  it('the project manager puts people on, names sponsors, and a contributor cannot', async () => {
    const { projectId } = await portal();
    await people();
    const put = await call(as(ADA), 'project_member_save', {
      projectId,
      person: 'lin@example.com',
      role: 'product_owner',
    });
    expect(put).toEqual({
      isError: false,
      text: 'lin@example.com is on the project as Product owner.',
    });
    const named = await call(as(ADA), 'project_sponsors_set', {
      projectId,
      sponsors: ['sue@example.com'],
      approval: 'all',
    });
    expect(named.isError).toBe(false);
    const read = JSON.parse((await call(as(ADA), 'project_read', { projectId })).text);
    expect(read.sponsorsApprove).toBe('all');
    expect(
      read.people
        .filter((person: { sponsor: boolean }) => person.sponsor)
        .map((person: { subject: string }) => person.subject)
    ).toEqual([SUE]);
    const refused = await call(as(KAT), 'project_member_save', {
      projectId,
      person: 'lin@example.com',
      role: 'manager',
    });
    expect(refused.text).toMatch(/Only the project manager/);
  });

  it('a project keeps its project manager', async () => {
    const { projectId } = await portal();
    const refused = await call(as(ADA), 'project_member_remove', { projectId, person: ADA });
    expect(refused.text).toMatch(/needs a project manager/);
  });

  it('the plan’s changers remove a milestone, and the project manager deletes the project', async () => {
    const { projectId } = await portal();
    const [milestone] = await db.store.projects.listMilestones([projectId]);
    const removed = await call(as(ADA, PLANNER), 'project_milestone_remove', {
      projectId,
      milestoneId: milestone.id,
    });
    expect(removed.isError).toBe(false);
    expect(await db.store.projects.listDeliverables([projectId])).toEqual([]);
    expect((await call(as(KAT), 'project_delete', { projectId })).isError).toBe(true);
    expect((await call(as(ADA), 'project_delete', { projectId })).text).toBe('Project deleted.');
    expect(await db.store.projects.get(projectId)).toBeNull();
  });

  it('a person hands their work to their bot and takes it back; a bot does neither', async () => {
    const { projectId, flow } = await portal();
    const refused = await call(as(KAT, WRITER), 'project_deliverable_hand_to_bot', {
      projectId,
      deliverableId: flow,
      bot: 'Writer',
    });
    expect(refused.text).toMatch(/for a person to do/);
    const handed = await call(as(KAT), 'project_deliverable_hand_to_bot', {
      projectId,
      deliverableId: flow,
      bot: 'writer',
    });
    expect(handed.isError).toBe(false);
    const helper = async () =>
      (await db.store.projects.listDeliverables([projectId])).find((row) => row.id === flow)
        ?.helperAgentId;
    expect(await helper()).toBe(WRITER);
    await call(as(KAT), 'project_deliverable_hand_to_bot', {
      projectId,
      deliverableId: flow,
      bot: null,
    });
    expect(await helper()).toBeNull();
  });

  it('a person brings in their own bots only, and takes them off', async () => {
    const { projectId } = await portal();
    expect((await call(as(KAT), 'project_bot_bring', { projectId, bot: 'Planner' })).text).toMatch(
      /no bot of that name/
    );
    expect(
      (await call(as(KAT), 'project_bot_bring', { projectId, bot: 'Reader', focus: 'Proofs' })).text
    ).toBe('Reader is on the project.');
    expect((await call(as(KAT), 'project_bot_remove', { projectId, bot: 'Reader' })).isError).toBe(
      false
    );
    const bots = (await db.store.projects.listBots([projectId])).map((bot) => bot.agentId);
    expect(bots).not.toContain(READER);
  });

  it('a draft charter is withdrawn by whoever changes the plan', async () => {
    const { projectId } = await portal();
    const text = {
      why: 'Fewer calls',
      done: [],
      inScope: [],
      outOfScope: [],
      decides: [],
      risks: [],
    };
    await call(as(ADA), 'project_charter_draft', { projectId, text });
    expect((await call(as(ADA), 'project_charter_withdraw', { projectId })).isError).toBe(false);
    const read = JSON.parse((await call(as(ADA), 'project_read', { projectId })).text);
    expect(read.charterBeingWritten).toBeNull();
  });
});
