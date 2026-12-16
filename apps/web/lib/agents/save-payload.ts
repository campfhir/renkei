/**
 * why: the save (PUT /api/agents/{id}) replaces the whole definition, and a
 * field left out is saved as empty. So a screen that changes one thing about
 * a bot sends it back as it stands with its one change laid over it.
 *
 * invariant: pure, so the screens' models can build their request with it.
 */

import type { TriggerDraft } from '@renkei/agents';
import type { StoredAgent } from './store';

export type AgentSaveBody = ReturnType<typeof savePayloadOf>;

/** invariant: a watch already stored names itself by id; a new one has none. */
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
  /**
   * invariant: has its summary written again, as a save of its instructions
   * does.
   */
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
