/**
 * The "What it may do" tab of a bot's page: loads what the editor
 * (permissions-panel.tsx) needs and hands it over.
 *
 * Everything is read for the bot's OWNER, not for whoever is looking: a
 * bot works on its owner's accounts, so what it can be given is what the
 * owner has connected, and a save is checked against the same list
 * (lib/agents/save.ts). The page has already decided the viewer may see
 * this bot before it draws the tab; `canEdit` says whether they may change
 * it.
 *
 * The organization's two rules ride along: the tools it locks, which
 * always ask, and when a person must accept a bot's changes whatever the
 * bot is allowed. Under the tools, where a connector is connected more
 * than once, which servers, orgs and accounts it may reach
 * (accounts-panel.tsx).
 *
 * What the bot is for goes too — its instructions, its description and
 * what it watches — so the panel can put the connectors its job calls
 * for above the rest (`suggestedConnectors`), and offer to connect what
 * it mentions that its owner has not connected (`suggestedToConnect`).
 */

import { isOrganizationBot } from '@renkei/agents';
import { DEFAULT_ORG_SETTINGS, getOrgSettings } from '@renkei/settings';
import { getAgentWithOwner, type StoredAgent } from '@/lib/agents/store';
import { listAvailableTools } from '@/lib/mcp-tools/tool-catalog';
import { couldConnect } from '@/lib/connectors/could-connect';
import { connectedInstances } from '@/lib/connectors/connected-instances';
import { accountChoicesFor } from '@/lib/organization-accounts/connection';
import AccountsPanel from './accounts-panel';
import PermissionsPanel from './permissions-panel';
import { offeredToBot, suggestedToConnect, watchesOf, type BotJob } from './permissions.model';

export default async function PermissionsTab({
  agent,
  canEdit,
}: {
  agent: StoredAgent;
  canEdit: boolean;
}): Promise<React.ReactNode> {
  // Only the owner's subject is taken from this read; the bot itself is
  // the one the page resolved access to.
  const owned = await getAgentWithOwner(agent.id);
  if (!owned) return null;

  const [tools, settings, instances, accounts, offers] = await Promise.all([
    listAvailableTools(owned.ownerSubject),
    getOrgSettings(),
    // The servers and orgs the owner is connected to, and the
    // organization's accounts open to them for a product they have not
    // connected themselves: the bot can be kept to some of a connector's.
    connectedInstances(owned.ownerSubject),
    accountChoicesFor(owned.ownerSubject),
    // What the owner could connect and has not, for what the job mentions
    // of it. An organization's bot has no person to connect anything.
    canEdit && !isOrganizationBot(owned.ownerSubject)
      ? couldConnect(owned.ownerSubject)
      : Promise.resolve([]),
  ]);
  const org = settings.ok ? settings.val : DEFAULT_ORG_SETTINGS;
  const job: BotJob = {
    instructions: agent.instructions,
    description: agent.description,
    watches: watchesOf(agent.triggers),
  };

  return (
    <>
      <PermissionsPanel
        agent={agent}
        catalog={offeredToBot(tools)}
        job={job}
        toConnect={suggestedToConnect(job, offers)}
        lockedTools={org.lockedHighRiskTools}
        actApprovalPolicy={org.agentActStepsRequireApproval}
        canEdit={canEdit}
      />
      <AccountsPanel
        agent={agent}
        catalog={tools.map((tool) => ({ name: tool.name, connector: tool.connector }))}
        instances={{ ...Object.fromEntries(instances), ...accounts }}
        canEdit={canEdit}
      />
    </>
  );
}
