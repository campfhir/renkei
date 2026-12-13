/**
 * The project tools' contract: a person, or a bot they brought into the
 * project, does there what that person may; a bot that was not brought
 * in sees nothing; a bot changes only the work handed to it unless its
 * person changes the plan; and signing off is not something
 * project_deliverable_update can do. Run against a database of the
 * test's own, with the project key stood in for (text is kept as given)
 * and no bot actually started.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { PROJECT_TOOLS } from '@renkei/agents';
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

it('registers exactly the tools the run engine knows as the project tools', () => {
  expect([...as(ADA).keys()].sort()).toEqual([...PROJECT_TOOLS].sort());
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
    expect(plan.bots).toContainEqual({ name: 'Writer', worksFor: KAT, thereFor: 'Emails' });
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
    expect(refused.text).toMatch(/stakeholder follows the work/);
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
