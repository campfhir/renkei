/**
 * The description-regeneration rules of the one save path: a save that
 * changes nothing the author can see (the list's on/off toggle, stored
 * instructions merely re-normalized) must not spend a model call; an
 * explicit refresh or a real content change must. And the save validates
 * the tool selection against the owner's own projection.
 */

jest.mock('next/server', () => ({ after: (task: () => unknown) => void task() }));
jest.mock('@/lib/mcp-tools/tool-catalog', () => ({
  listAvailableTools: jest.fn(async () => [{ name: 'jira_search_issues', appOnly: false }]),
}));
jest.mock('@/lib/agents/store', () => ({
  getAgent: jest.fn(),
  listAgentNames: jest.fn(async () => []),
  createAgent: jest.fn(),
  updateAgent: jest.fn(async () => ({ apiKeys: [] })),
}));
jest.mock('@/lib/agents/access-grants', () => ({ listOrganizationBots: jest.fn(async () => []) }));
jest.mock('@/lib/agents/describe', () => ({ generateAgentDescription: jest.fn(async () => {}) }));
jest.mock('@/lib/agents/edit-notification', () => ({ notifyAgentEdited: jest.fn() }));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import type { AgentDraft } from '@renkei/agents';
import { saveAgent } from './save';

const storeMock = jest.requireMock<{
  getAgent: jest.Mock;
  listAgentNames: jest.Mock;
  createAgent: jest.Mock;
  updateAgent: jest.Mock;
}>('@/lib/agents/store');
const accessMock = jest.requireMock<{ listOrganizationBots: jest.Mock }>(
  '@/lib/agents/access-grants'
);
const describeMock = jest.requireMock<{ generateAgentDescription: jest.Mock }>(
  '@/lib/agents/describe'
);

const existing = {
  id: 'agent-1',
  name: 'Thinker',
  description: 'Thinks.',
  descriptionStatus: 'failed',
  reviewNotes: null,
  // Stored with trailing whitespace on purpose: normalization trims it,
  // and that alone must not read as an edit.
  instructions: '## Goal\n\nThink it through.\n\n',
  tools: ['jira_search_issues'],
  llmModelId: null,
  enabled: true,
  guardrails: null,
  canAskQuestions: false,
  allowedActions: [],
  triggers: [],
};

function parsedWith(overrides: Partial<AgentDraft> = {}, refreshDescription = false) {
  const draft: AgentDraft = {
    name: 'Thinker',
    instructions: existing.instructions,
    tools: [...existing.tools],
    triggers: [],
    enabled: false,
    llmModelId: null,
    guardrails: null,
    canAskQuestions: false,
    allowedActions: [],
    ...overrides,
  };
  return {
    input: { ...draft, triggers: [] },
    draft,
    refreshDescription,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  storeMock.getAgent.mockResolvedValue(existing);
});

describe('saveAgent description regeneration', () => {
  it('a toggle-shaped save never re-describes — renormalization included', async () => {
    const result = await saveAgent('auth0|alice', parsedWith(), {
      agentId: 'agent-1',
    });
    expect(result.outcome).toBe('saved');
    // Even with descriptionStatus 'failed' on the row: retries belong to a
    // real edit or the builder's re-check, never to the on/off toggle.
    expect(describeMock.generateAgentDescription).not.toHaveBeenCalled();
    expect(storeMock.updateAgent).toHaveBeenCalledWith(
      'auth0|alice',
      'agent-1',
      expect.anything(),
      expect.objectContaining({ markDescriptionStale: false })
    );
  });

  it('an explicit refresh re-describes', async () => {
    await saveAgent('auth0|alice', parsedWith({}, true), { agentId: 'agent-1' });
    expect(describeMock.generateAgentDescription).toHaveBeenCalledTimes(1);
  });

  it('a real content change re-describes', async () => {
    await saveAgent('auth0|alice', parsedWith({ instructions: '## Goal\n\nThink harder.' }), {
      agentId: 'agent-1',
    });
    expect(describeMock.generateAgentDescription).toHaveBeenCalledTimes(1);
  });

  it('letting an action run without asking is a change worth re-describing', async () => {
    await saveAgent('auth0|alice', parsedWith({ allowedActions: ['jira_search_issues'] }), {
      agentId: 'agent-1',
    });
    expect(describeMock.generateAgentDescription).toHaveBeenCalledTimes(1);
  });
});

describe('validation against the owner’s tools', () => {
  it('refuses a tool the owner does not have', async () => {
    const result = await saveAgent('auth0|alice', parsedWith({ tools: ['gone_tool'] }), {
      agentId: 'agent-1',
    });
    expect(result).toEqual({
      outcome: 'invalid',
      issues: [expect.objectContaining({ path: 'tools.0' })],
    });
  });
});

describe('chained triggers', () => {
  const OWN = '11111111-1111-4111-8111-111111111111';
  const FOREIGN = '22222222-2222-4222-8222-222222222222';
  const chained = (callerAgentId: string) =>
    parsedWith({ triggers: [{ kind: 'agent', callerAgentId }], enabled: true });

  it('refuses a trigger on a bot the owner does not own', async () => {
    storeMock.listAgentNames.mockResolvedValue([{ id: OWN, name: 'Mine' }]);
    const result = await saveAgent('auth0|alice', chained(FOREIGN), { agentId: 'agent-1' });
    expect(result).toEqual({
      outcome: 'invalid',
      issues: [expect.objectContaining({ path: 'triggers.0' })],
    });
    expect(storeMock.updateAgent).not.toHaveBeenCalled();
  });

  it('accepts a trigger on one of the owner’s own bots', async () => {
    storeMock.listAgentNames.mockResolvedValue([{ id: OWN, name: 'Mine' }]);
    const result = await saveAgent('auth0|alice', chained(OWN), { agentId: 'agent-1' });
    expect(result.outcome).toBe('saved');
  });
});

describe('API triggers added through an access grant', () => {
  const api = { kind: 'api' as const, inputs: [] };

  it('are refused: the key would outlive the grant', async () => {
    const result = await saveAgent(
      'auth0|grantee',
      parsedWith({ triggers: [api], enabled: true }),
      { agentId: 'agent-1', ownerSubject: 'auth0|owner' }
    );
    expect(result).toEqual({
      outcome: 'invalid',
      issues: [expect.objectContaining({ path: 'triggers' })],
    });
    expect(storeMock.updateAgent).not.toHaveBeenCalled();
  });

  it('are allowed to the owner', async () => {
    const result = await saveAgent('auth0|owner', parsedWith({ triggers: [api], enabled: true }), {
      agentId: 'agent-1',
    });
    expect(result.outcome).toBe('saved');
  });

  it('may stay when the bot already has one', async () => {
    storeMock.getAgent.mockResolvedValue({
      ...existing,
      triggers: [{ id: 't1', kind: 'api', enabled: true, draft: api }],
    });
    const result = await saveAgent(
      'auth0|grantee',
      parsedWith({ triggers: [api], enabled: true }),
      { agentId: 'agent-1', ownerSubject: 'auth0|owner' }
    );
    expect(result.outcome).toBe('saved');
  });
});

describe('a bot the organization owns', () => {
  const ORG = 'org:bots';
  const OWN = '11111111-1111-4111-8111-111111111111';
  const THEIRS = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    storeMock.createAgent.mockResolvedValue({ agentId: 'agent-2', apiKeys: [] });
    storeMock.listAgentNames.mockResolvedValue([{ id: OWN, name: 'Service desk' }]);
    accessMock.listOrganizationBots.mockResolvedValue([]);
  });

  it('is made the organization’s, not the admin’s who made it', async () => {
    const result = await saveAgent('auth0|admin', parsedWith(), { ownerSubject: ORG });
    expect(result.outcome).toBe('saved');
    expect(storeMock.createAgent).toHaveBeenCalledWith(ORG, expect.anything());
  });

  it('is changed by an admin as an owner changes their own, a way in for another system included', async () => {
    const api = { kind: 'api' as const, inputs: [] };
    const result = await saveAgent('auth0|admin', parsedWith({ triggers: [api], enabled: true }), {
      agentId: 'agent-1',
      ownerSubject: ORG,
    });
    expect(result.outcome).toBe('saved');
    expect(storeMock.updateAgent).toHaveBeenCalledWith(
      ORG,
      'agent-1',
      expect.anything(),
      expect.anything()
    );
  });

  it('is not started by an event: those are the person’s whose account they happen in', async () => {
    const watching = parsedWith({
      triggers: [{ kind: 'event', eventId: 'microsoft/mail.received' }],
    });
    const result = await saveAgent('auth0|admin', watching, { ownerSubject: ORG });
    expect(result).toEqual({
      outcome: 'invalid',
      issues: [expect.objectContaining({ path: 'triggers' })],
    });
    expect(storeMock.createAgent).not.toHaveBeenCalled();
  });

  it('works with the organization’s other bots and nobody’s own', async () => {
    const withMate = (id: string) => parsedWith({ teammates: [id] });
    expect((await saveAgent('auth0|admin', withMate(OWN), { ownerSubject: ORG })).outcome).toBe(
      'saved'
    );
    expect(await saveAgent('auth0|admin', withMate(THEIRS), { ownerSubject: ORG })).toEqual({
      outcome: 'invalid',
      issues: [expect.objectContaining({ path: 'teammates' })],
    });
  });

  it('is a teammate a person may give their own bot when it is open to them', async () => {
    const withMate = parsedWith({ teammates: [THEIRS] });
    expect(await saveAgent('auth0|alice', withMate, { agentId: 'agent-1' })).toEqual({
      outcome: 'invalid',
      issues: [expect.objectContaining({ path: 'teammates' })],
    });
    accessMock.listOrganizationBots.mockResolvedValue([{ agent: { id: THEIRS } }]);
    expect((await saveAgent('auth0|alice', withMate, { agentId: 'agent-1' })).outcome).toBe(
      'saved'
    );
  });
});
