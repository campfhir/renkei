/**
 * The organization's bots: who manages one, who may ask one, and who
 * never hears of it.
 */

const keyStatus = jest.fn();
jest.mock('@renkei/delegate-client', () => ({
  delegateClient: () => ({ organizationKeyStatus: keyStatus }),
}));

import { randomUUID } from 'node:crypto';
import { ORGANIZATION_BOT_SUBJECT } from '@renkei/agents';
import { useTestDataStore } from '@renkei/db/testing';
import { ok, err } from '@campfhir/safe-functions/helpers';
import {
  listAgentsManagedBy,
  listAgentsSharedWith,
  resolveAgentAccess,
  resolveAgentUse,
} from './access-grants';
import { isOrganizationAdmin, parseAudience } from './organization-bots';

const ADMIN = 'admin';
const ADA = 'ada';
const GRACE = 'grace';

const db = useTestDataStore();

async function organizationBot(name: string, open: { subjects?: string[]; roleIds?: string[] }) {
  const id = randomUUID();
  await db.store.agents.create({
    id,
    ownerSubject: ORGANIZATION_BOT_SUBJECT,
    name,
    instructions: '## Goal\n\nAnswer questions about open tickets.',
    tools: ['jira_search_issues'],
    llmModelId: null,
    enabled: true,
    guardrails: 'Never close a ticket.',
    canAskQuestions: true,
    allowedActions: [],
  });
  await db.store.agents.setAudience(ORGANIZATION_BOT_SUBJECT, id, {
    subjects: open.subjects ?? [],
    roleIds: open.roleIds ?? [],
  });
  return id;
}

/** A role, held by these people; its id. */
async function role(name: string, ...holders: string[]): Promise<string> {
  const id = randomUUID();
  const at = new Date();
  await db.store.roles.create({ id, name, permissions: [], by: ADMIN, at });
  for (const subject of holders) {
    await db.store.roles.give({ subject, roleIds: [id], by: ADMIN, at });
  }
  return id;
}

const person = (subject: string, idpGroups: string[] = []) =>
  db.store.identities.upsert({
    subject,
    email: `${subject}@example.com`,
    displayName: subject,
    idpGroups,
  });

beforeEach(() => {
  keyStatus.mockResolvedValue(ok({ exists: true, holders: [ADMIN], available: [ADMIN] }));
});

describe('an admin', () => {
  it('is a person who holds the organization’s key', async () => {
    expect(await isOrganizationAdmin(ADMIN)).toBe(true);
    expect(await isOrganizationAdmin(ADA)).toBe(false);
  });

  it('is nobody while the key service does not answer', async () => {
    keyStatus.mockResolvedValue(err('DELEGATE_UNREACHABLE'));
    expect(await isOrganizationAdmin(ADMIN)).toBe(false);
  });

  it('is to the organization’s bot what an owner is to their own, open to them or not', async () => {
    const agentId = await organizationBot('Service desk', {});
    const access = await resolveAgentAccess(ADMIN, agentId);
    expect(access).toMatchObject({
      ownerSubject: ORGANIZATION_BOT_SUBJECT,
      viewerIsOwner: true,
      grant: null,
    });
    expect(access?.agent.guardrails).toBe('Never close a ticket.');
    const managed = await listAgentsManagedBy(ADMIN);
    expect(managed).toMatchObject([{ access: 'manage', ownerName: 'The organization' }]);
  });
});

describe('a person the bot is open to', () => {
  it('may ask it, by name or through a role they hold, and sees nothing of how it is set up', async () => {
    await person(ADA);
    await person(GRACE);
    const support = await role('Support', GRACE);
    const agentId = await organizationBot('Service desk', { subjects: [ADA], roleIds: [support] });
    for (const subject of [ADA, GRACE]) {
      const use = await resolveAgentUse(subject, agentId);
      expect(use).toMatchObject({ viewerIsOwner: false, grant: { access: 'ask' } });
      expect(use?.agent).toMatchObject({
        name: 'Service desk',
        instructions: '',
        guardrails: null,
      });
      expect(await resolveAgentAccess(subject, agentId)).toBeNull();
    }
  });

  it('finds it among the bots they can ask, and none to manage', async () => {
    await person(ADA);
    await organizationBot('Service desk', { subjects: [ADA] });
    await organizationBot('Payroll', { subjects: [GRACE] });
    const listed = await listAgentsSharedWith(ADA);
    expect(listed.map((listing) => [listing.agent.name, listing.access])).toEqual([
      ['Service desk', 'ask'],
    ]);
    expect(await listAgentsManagedBy(ADA)).toEqual([]);
  });
});

describe('anybody else', () => {
  it('never hears of it', async () => {
    await person(GRACE);
    await role('Sales', GRACE);
    const support = await role('Support');
    const agentId = await organizationBot('Service desk', { subjects: [ADA], roleIds: [support] });
    expect(await resolveAgentUse(GRACE, agentId)).toBeNull();
    expect(await listAgentsSharedWith(GRACE)).toEqual([]);
  });
});

describe('who a bot is open to, as a request sends it', () => {
  it('is people by name and roles by id, trimmed and once each', () => {
    expect(parseAudience({ subjects: [' ada ', 'ada', ''], roleIds: ['r1', 'r1'] })).toEqual({
      subjects: ['ada'],
      roleIds: ['r1'],
    });
    expect(parseAudience({})).toEqual({ subjects: [], roleIds: [] });
  });

  it('is refused when it is no list of names, or names something that is no person', () => {
    expect(parseAudience(null)).toHaveProperty('error');
    expect(parseAudience({ subjects: 'ada' })).toHaveProperty('error');
    expect(parseAudience({ subjects: [1] })).toHaveProperty('error');
    expect(parseAudience({ subjects: ['org:bots'] })).toHaveProperty('error');
  });
});
