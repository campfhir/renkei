/**
 * The Watches tab of a bot's page: loads what the cards
 * (watches-panel.tsx) need and hands it over.
 *
 * Like "What it may do", everything is read for the bot's OWNER, not for
 * whoever is looking: a watch brings in what happens in the owner's
 * accounts, so the connectors offered are the ones the owner can use. A
 * connector's tools are in a person's list only while it is switched on
 * for them and connected, which is how this knows.
 */

import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import type { StoredAgent } from '@/lib/agents/store';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { listAvailableTools } from '@/lib/mcp-tools/tool-catalog';
import { loadCalendarOptions } from '@/lib/schedule-calendars';
import WatchesPanel from './watches-panel';
import type { OtherBot } from './watches.model';

export default async function WatchesTab({
  agent,
  ownerSubject,
  others,
  organization,
  canEdit,
}: {
  agent: StoredAgent;
  ownerSubject: string;
  /** The owner's other bots. */
  others: OtherBot[];
  organization: boolean;
  canEdit: boolean;
}): Promise<React.ReactNode> {
  const [tools, calendars] = await Promise.all([
    listAvailableTools(ownerSubject),
    loadCalendarOptions().catch(async (error: unknown) => {
      logger.error(
        'the Watches tab of bot "{agent}" was opened for {actor}, but the holiday calendars could not be listed; a schedule offers none: {error}',
        {
          component: 'web/agents',
          ...(await whoIs(ownerSubject)),
          agentId: agent.id,
          agent: agent.name,
          error: error instanceof Error ? error.message : String(error),
        }
      );
      return [];
    }),
  ]);
  const connectors = [
    ...new Set(tools.flatMap((tool) => (tool.connector ? [tool.connector] : []))),
  ];

  return (
    <WatchesPanel
      agent={agent}
      others={others}
      connectors={connectors}
      catalog={CONNECTOR_CATALOG.map((entry) => ({
        capabilityKey: entry.capabilityKey,
        label: entry.label,
      }))}
      calendars={calendars}
      organization={organization}
      canEdit={canEdit}
    />
  );
}
