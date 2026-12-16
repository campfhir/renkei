/**
 * invariant: the caller's tool projection is the same list the MCP route serves
 * (no new endpoint, the usage-page pattern).
 *
 * why: the model roster and the holiday calendars belong to other areas (chat
 * models, schedule calendars) and are read through their own loaders; without a
 * database those read as empty rather than failing the page.
 */

import type { BlackoutEntry } from '@renkei/agents';
import { DEFAULT_ORG_SETTINGS } from '@renkei/settings';
import { getOrgSettings } from '@renkei/settings';
import { listAvailableTools, type ToolDescriptor } from '@/lib/mcp-tools/tool-catalog';
import { listAgents } from '@/lib/agents/store';
import { listChatModels } from '@/lib/chat/models';
import { loadCalendarOptions } from '@/lib/schedule-calendars';
import { logger } from '@/lib/logger';
import { connectedInstances, type ConnectedInstance } from '@/lib/connectors/connected-instances';
import { accountChoicesFor } from '@/lib/organization-accounts/connection';
import { whoIs } from '@/lib/log-actor';

export interface BuilderData {
  tools: ToolDescriptor[];
  otherAgents: { id: string; name: string }[];
  models: { id: string; label: string; isDefault: boolean }[];
  /**
   * why: the org's hard limits on every run are shown beside the instructions
   * so an author writes for the budget the agent will actually have.
   */
  runLimits: { minutes: number; toolCalls: number };
  /**
   * invariant: the org's policy on when a person must accept staged actions
   * anyway.
   */
  actApprovalPolicy: 'externally_triggered' | 'all' | 'off';
  /**
   * invariant: the organization's locked high-risk tools always wait, whatever
   * the agent is allowed.
   */
  lockedTools: string[];
  /**
   * invariant: the servers and orgs the owner is connected to, by connector:
   * the agent can be kept to some of a connector's (lib/connectors/connected-instances.ts).
   * With them, the organization's accounts open to the owner for a product they
   * have not connected themselves.
   */
  instances: Record<string, ConnectedInstance[]>;
  /**
   * why: dates included. The schedule editor's live next-run preview computes
   * client-side with the same function the server uses, so it needs the real
   * blackout dates, not just names.
   */
  calendars: { id: string; name: string; dates: BlackoutEntry[] }[];
}

export async function loadBuilderData(
  subject: string,
  excludeAgentId?: string
): Promise<BuilderData> {
  const [tools, instances, accounts, agents, modelRows, settings, calendars] = await Promise.all([
    listAvailableTools(subject),
    connectedInstances(subject),
    accountChoicesFor(subject),
    listAgents(subject),
    // why: an agent runs on a chat model; an image generation model cannot
    // answer.
    listChatModels().catch(async (error: unknown) => {
      logger.error(
        '{actor} opened the agent builder, but the chat models could not be listed; the model picker is empty: {error}',
        {
          component: 'web/agents',
          ...(await whoIs(subject)),
          error: error instanceof Error ? error.message : String(error),
        }
      );
      return [];
    }),
    getOrgSettings(),
    loadCalendarOptions().catch(async (error: unknown) => {
      logger.error(
        '{actor} opened the agent builder, but the holiday calendars could not be listed; the schedule editor offers none: {error}',
        {
          component: 'web/agents',
          ...(await whoIs(subject)),
          error: error instanceof Error ? error.message : String(error),
        }
      );
      return [];
    }),
  ]);
  const org = settings.ok ? settings.val : DEFAULT_ORG_SETTINGS;
  return {
    tools,
    instances: { ...Object.fromEntries(instances), ...accounts },
    otherAgents: agents
      .filter((agent) => agent.id !== excludeAgentId)
      .map((agent) => ({ id: agent.id, name: agent.name })),
    // why: the picker lists models by label, while the chat roster puts the
    // default first.
    models: [...modelRows]
      .sort((left, right) => left.label.localeCompare(right.label))
      .map((model) => ({ id: model.id, label: model.label, isDefault: model.isDefault })),
    runLimits: { minutes: org.agentRunTimeoutMinutes, toolCalls: org.agentRunToolCallBudget },
    actApprovalPolicy: org.agentActStepsRequireApproval,
    lockedTools: org.lockedHighRiskTools,
    calendars,
  };
}
