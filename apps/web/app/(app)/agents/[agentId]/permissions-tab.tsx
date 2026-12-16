/**
 * why: everything is read for the bot's owner, not for whoever is looking. A
 * bot works on its owner's accounts, so what it can be given is what the owner
 * has connected, and a save is checked against the same list
 * (lib/agents/save.ts).
 *
 * invariant: the page has already decided the viewer may see this bot before it
 * draws the tab; `canEdit` says whether they may change it.
 */

import { DEFAULT_ORG_SETTINGS, getOrgSettings } from '@renkei/settings';
import { getAgentWithOwner, type StoredAgent } from '@/lib/agents/store';
import { listAvailableTools } from '@/lib/mcp-tools/tool-catalog';
import { connectedInstances } from '@/lib/connectors/connected-instances';
import { accountChoicesFor } from '@/lib/organization-accounts/connection';
import AccountsPanel from './accounts-panel';
import PermissionsPanel from './permissions-panel';
import { offeredToBot, watchesOf, type BotJob } from './permissions.model';

export default async function PermissionsTab({
  agent,
  canEdit,
}: {
  agent: StoredAgent;
  canEdit: boolean;
}): Promise<React.ReactNode> {
  // invariant: only the owner's subject is taken from this read; the bot itself
  // is the one the page resolved access to.
  const owned = await getAgentWithOwner(agent.id);
  if (!owned) return null;

  const [tools, settings, instances, accounts] = await Promise.all([
    listAvailableTools(owned.ownerSubject),
    getOrgSettings(),

    connectedInstances(owned.ownerSubject),
    accountChoicesFor(owned.ownerSubject),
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
