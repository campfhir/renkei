/**
 * The body a save of a bot sends (PUT /api/agents/{id}) when a screen
 * changes one thing about it: the on/off switch, its name, who it works
 * with, what it watches, what it may do. The save replaces the whole definition, and a field left out
 * is saved as empty, so every such screen sends the bot back as it stands
 * with its one change laid over it.
 *
 * Pure, so the screens' models can build their request with it.
 */

import type { TriggerDraft } from '@renkei/agents';
import type { StoredAgent } from './store';

export type AgentSaveBody = ReturnType<typeof savePayloadOf>;

/** A watch as a save sends it: one already stored names itself by id, a new one has none. */
export interface TriggerSave {
  id?: string;
  draft: TriggerDraft;
  enabled: boolean;
}

type Change = Partial<
  Pick<
    StoredAgent,
    | 'enabled'
    | 'tools'
    | 'allowedActions'
    | 'teammates'
    | 'instructions'
    | 'name'
    | 'llmModelId'
    | 'guardrails'
    | 'canAskQuestions'
    | 'connectorInstances'
  >
> & {
  triggers?: TriggerSave[];
  /** Have its summary written again, as a save of its instructions does. */
  refreshDescription?: boolean;
};

export function savePayloadOf(agent: StoredAgent, change: Change = {}) {
  return {
    name: agent.name,
    instructions: agent.instructions,
    tools: agent.tools,
    triggers: agent.triggers.map((trigger): TriggerSave => ({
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
