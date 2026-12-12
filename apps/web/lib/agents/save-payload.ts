/**
 * The body a save of a bot sends (PUT /api/agents/{id}) when a screen
 * changes one thing about it: the on/off switch, who it works with, what
 * it may do. The save replaces the whole definition, and a field left out
 * is saved as empty, so every such screen sends the bot back as it stands
 * with its one change laid over it.
 *
 * Pure, so the screens' models can build their request with it.
 */

import type { StoredAgent } from './store';

export type AgentSaveBody = ReturnType<typeof savePayloadOf>;

type Change = Partial<
  Pick<StoredAgent, 'enabled' | 'tools' | 'allowedActions' | 'teammates' | 'instructions' | 'name'>
>;

export function savePayloadOf(agent: StoredAgent, change: Change = {}) {
  return {
    name: agent.name,
    instructions: agent.instructions,
    tools: agent.tools,
    triggers: agent.triggers.map((trigger) => ({
      id: trigger.id,
      draft: trigger.draft,
      enabled: trigger.enabled,
    })),
    enabled: agent.enabled,
    llmModelId: agent.llmModelId,
    guardrails: agent.guardrails,
    canAskQuestions: agent.canAskQuestions,
    allowedActions: agent.allowedActions,
    connectorInstances: agent.connectorInstances,
    teammates: agent.teammates,
    ...change,
  };
}
