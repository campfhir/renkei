import { savePayloadOf } from './save-payload';
import type { StoredAgent } from './store';

const AGENT: StoredAgent = {
  id: 'agent-1',
  name: 'Inbox helper',
  description: null,
  descriptionStatus: 'ok',
  reviewNotes: null,
  instructions: '## Goal\n\nSort the inbox.',
  tools: ['outlook_search_mail', 'outlook_send_mail'],
  revision: 1,
  llmModelId: 'model-1',
  enabled: true,
  guardrails: 'Never delete mail.',
  canAskQuestions: true,
  allowedActions: ['outlook_send_mail'],
  connectorInstances: ['mirth:east'],
  teammates: ['agent-2'],
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  triggers: [],
};

describe('the body a one-change save sends', () => {
  it('sends the bot back whole, so nothing the save replaces is lost', () => {
    expect(savePayloadOf(AGENT)).toEqual({
      name: 'Inbox helper',
      instructions: '## Goal\n\nSort the inbox.',
      tools: ['outlook_search_mail', 'outlook_send_mail'],
      triggers: [],
      enabled: true,
      llmModelId: 'model-1',
      guardrails: 'Never delete mail.',
      canAskQuestions: true,
      allowedActions: ['outlook_send_mail'],
      connectorInstances: ['mirth:east'],
      teammates: ['agent-2'],
    });
  });

  it('lays the one change over it', () => {
    const body = savePayloadOf(AGENT, { enabled: false });
    expect(body.enabled).toBe(false);
    expect(body.connectorInstances).toEqual(['mirth:east']);
    expect(body.teammates).toEqual(['agent-2']);
  });
});
