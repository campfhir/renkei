/**
 * Sharing a bot: what each kind of share admits a person to.
 */

import { randomUUID } from 'node:crypto';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import {
  grantAgentAccess,
  hasActiveGrant,
  listAgentAccessGrants,
  listAgentsManagedBy,
  listAgentsSharedWith,
  resolveAgentAccess,
  resolveAgentUse,
} from './access-grants';

const ADA = 'ada';
const GRACE = 'grace';

async function bot(name: string): Promise<string> {
  const id = randomUUID();
  await createStore.agents.create({
    id,
    ownerSubject: ADA,
    name,
    instructions: '## Goal\n\nKeep the tickets triaged.',
    tools: ['jira_search_issues'],
    llmModelId: null,
    enabled: true,
    guardrails: 'Never close a ticket.',
    canAskQuestions: true,
    allowedActions: [],
  });
  return id;
}

let createStore: ReturnType<typeof createMemoryDataStore>;

beforeEach(() => {
  createStore = createMemoryDataStore();
  registerDataStore(createStore);
});
afterEach(() => resetDataStore());

const share = (agentId: string, access: 'ask' | 'manage', changes: 'deny' | 'ask' | 'allow') =>
  grantAgentAccess(ADA, agentId, { granteeSubject: GRACE, expiresAt: null, access, changes });

describe('a person who can ask a bot', () => {
  it('may hand it a task, and is nobody to its pages and routes', async () => {
    const agentId = await bot('Triage');
    await share(agentId, 'ask', 'deny');
    const use = await resolveAgentUse(GRACE, agentId);
    expect(use?.grant).toMatchObject({ access: 'ask', changes: 'deny' });
    expect(await resolveAgentAccess(GRACE, agentId)).toBeNull();
    expect(await hasActiveGrant(agentId, GRACE)).toBe(false);
  });

  it('finds it among the bots shared with them, without how it is set up', async () => {
    const agentId = await bot('Triage');
    await share(agentId, 'ask', 'ask');
    const [listing] = await listAgentsSharedWith(GRACE);
    expect(listing).toMatchObject({ access: 'ask', ownerSubject: ADA });
    expect(listing?.agent).toMatchObject({
      name: 'Triage',
      enabled: true,
      instructions: '',
      guardrails: null,
      tools: [],
    });
    expect(await listAgentsManagedBy(GRACE)).toEqual([]);
  });
});

describe('a person who can manage a bot', () => {
  it('sees it as its owner does', async () => {
    const agentId = await bot('Triage');
    await share(agentId, 'manage', 'ask');
    const access = await resolveAgentAccess(GRACE, agentId);
    expect(access).toMatchObject({ viewerIsOwner: false, ownerSubject: ADA });
    expect(access?.agent.guardrails).toBe('Never close a ticket.');
    expect(await hasActiveGrant(agentId, GRACE)).toBe(true);
    expect((await listAgentsManagedBy(GRACE)).map((listing) => listing.agent.id)).toEqual([
      agentId,
    ]);
  });
});

describe('the owner’s list', () => {
  it('sharing again with the same person changes their share; it does not add one', async () => {
    const agentId = await bot('Triage');
    await share(agentId, 'ask', 'ask');
    await share(agentId, 'ask', 'allow');
    const shares = await listAgentAccessGrants(ADA, agentId);
    expect(shares?.map((row) => [row.granteeSubject, row.access, row.changes])).toEqual([
      [GRACE, 'ask', 'allow'],
    ]);
  });

  it('is the owner’s alone, and nobody shares a bot with themselves', async () => {
    const agentId = await bot('Triage');
    expect(await listAgentAccessGrants(GRACE, agentId)).toBeNull();
    expect(
      await grantAgentAccess(ADA, agentId, {
        granteeSubject: ADA,
        expiresAt: null,
        access: 'ask',
        changes: 'ask',
      })
    ).toBe('SELF');
  });
});
