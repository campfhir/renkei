/**
 * why: shared by the create (POST) and update (PUT) routes so the two can
 * never drift on what a submission looks like.
 *
 * invariant: structural parsing only. The business rules live in
 * @renkei/agents' validator, which runs on the parsed result.
 */

import { isTriggerDraft, triggerDraftIssue, type AgentDraft } from '@renkei/agents';
import type { SaveAgentInput, TriggerPayload } from '@/lib/agents/store';

export function parseAgentPayload(
  body: unknown
): { input: SaveAgentInput; draft: AgentDraft; refreshDescription: boolean } | { error: string } {
  if (typeof body !== 'object' || body === null) return { error: 'A JSON body is required' };
  const payload: {
    name?: unknown;
    instructions?: unknown;
    tools?: unknown;
    triggers?: unknown;
    enabled?: unknown;
    llmModelId?: unknown;
    guardrails?: unknown;
    canAskQuestions?: unknown;
    allowedActions?: unknown;
    connectorInstances?: unknown;
    teammates?: unknown;
    /**
     * invariant: from before per-action allowing, when true meant every
     * action. Read as all of its tools.
     */
    autoAcceptActions?: unknown;
    refreshDescription?: unknown;
  } = body;

  if (typeof payload.name !== 'string') return { error: 'name is required' };
  if (typeof payload.instructions !== 'string') {
    return { error: 'instructions is required — the bot’s instruction prompt, as text' };
  }
  if (
    !Array.isArray(payload.tools) ||
    !payload.tools.every((tool): tool is string => typeof tool === 'string')
  ) {
    return { error: 'tools must be a list of tool names' };
  }
  const instructions = payload.instructions;
  const tools = payload.tools;
  if (!Array.isArray(payload.triggers)) return { error: 'triggers must be a list' };

  const triggers: TriggerPayload[] = [];
  // why: a rejection here names the offending key and its accepted values.
  // This is the boundary, so the draft never reaches the validator's per-path
  // messages, and "malformed" alone leaves a caller writing a draft by hand
  // (over MCP, say) guessing at a grammar it cannot read anywhere.
  for (const [index, entry] of payload.triggers.entries()) {
    const at = `Trigger ${index + 1}`;
    if (typeof entry !== 'object' || entry === null) {
      return { error: `${at} must be a {draft, enabled} entry` };
    }
    const item: { id?: unknown; draft?: unknown; enabled?: unknown } = entry;
    if (item.draft === undefined) {
      // why: the likeliest wire mistake is a bare draft where the entry goes,
      // so this says which of the two shapes is missing rather than
      // describing the draft grammar for an entry that has no draft to
      // describe.
      return { error: `${at} needs a "draft" — an entry is {draft, enabled}` };
    }
    // invariant: the guard narrows and the issue function says why it
    // refused. Both run the same switch, so the reason can never disagree
    // with the verdict.
    if (!isTriggerDraft(item.draft)) {
      return { error: [at, triggerDraftIssue(item.draft)].filter(Boolean).join(': ') };
    }
    triggers.push({
      id: typeof item.id === 'string' ? item.id : undefined,
      draft: item.draft,
      enabled: item.enabled !== false,
    });
  }

  const enabled = payload.enabled === true;
  const llmModelId = typeof payload.llmModelId === 'string' ? payload.llmModelId : null;
  const guardrails =
    typeof payload.guardrails === 'string' && payload.guardrails.trim() ? payload.guardrails : null;
  const canAskQuestions = payload.canAskQuestions === true;
  const allowedActions = Array.isArray(payload.allowedActions)
    ? payload.allowedActions.filter((tool): tool is string => typeof tool === 'string')
    : payload.autoAcceptActions === true
      ? tools
      : [];
  const connectorInstances = Array.isArray(payload.connectorInstances)
    ? payload.connectorInstances.filter((key): key is string => typeof key === 'string')
    : [];
  const teammates = Array.isArray(payload.teammates)
    ? payload.teammates.filter((id): id is string => typeof id === 'string')
    : [];

  return {
    input: {
      name: payload.name,
      instructions,
      tools,
      triggers,
      enabled,
      llmModelId,
      guardrails,
      canAskQuestions,
      allowedActions,
      connectorInstances,
      teammates,
    },
    draft: {
      name: payload.name,
      instructions,
      tools,
      triggers: triggers.map((trigger) => trigger.draft),
      enabled,
      llmModelId,
      guardrails,
      canAskQuestions,
      allowedActions,
      connectorInstances,
      teammates,
    },
    // why: the builder's Save sets this: an explicit save rewrites the
    // summary unconditionally, because the person is about to be shown it for
    // review. The review panel's confirm omits it, so confirming never
    // re-stales the summary that was just read.
    refreshDescription: payload.refreshDescription === true,
  };
}
