/**
 * invariant: there are two kinds of share, chosen per person. "Can ask it"
 * ('ask'): the person may message the bot and bring it into their chats, but
 * does not see its instructions, what it knows or its owner's tasks, and cannot
 * change it. With it the owner says what their asking may lead to ('changes'):
 * nothing ('deny'), a change that waits for the owner ('ask'), or whatever the
 * bot is allowed ('allow'). The worker's engine keeps that rule (@renkei/agents
 * asked-by.ts). "Can manage it" ('manage'): the person sees the bot exactly as
 * the owner does, task details unredacted, editing allowed.
 *
 * invariant: the owner always resolves, share or not. resolveAgentAccess admits
 * the owner and a person who can manage: it is what the bot's pages and routes
 * ask, and they all show or change what only those two may. resolveAgentUse
 * admits anyone who may hand the bot a task: the owner and both kinds of share.
 * It is what the chat asks.
 *
 * security: managing shares (create, list, remove) is the owner's alone,
 * enforced structurally: every mutation is keyed by the owner's subject, so
 * someone else's row resolves to "not found".
 *
 * invariant: a bot the organization owns (@renkei/agents' organization-bot.ts)
 * has no owner to share it and no shares. An admin is to it what an owner is to
 * their own; a person the admins opened it to, by name or through a group, can
 * ask it and no more, and what their asking leads to is the bot's own
 * permissions, each change theirs to approve.
 *
 * why: expired rows give nothing but stay listed in the owner's sharing list,
 * marked lapsed, until the owner removes them. An expiry that silently vanished
 * would read as "I never shared this".
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, type AgentGrantAccess, type AgentGrantChanges } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import {
  ORGANIZATION_BOT_SUBJECT,
  isOpenTo,
  isOrganizationBot,
  type BotAsker,
} from '@renkei/agents';
import { idpGroupsFor } from '@/lib/identity';
import { ORGANIZATION_OWNER_NAME, isOrganizationAdmin } from './organization-bots';
import { getAgent, getAgentWithOwner, toStored, type StoredAgent } from './store';

export interface AgentAccess {
  agent: StoredAgent;
  ownerSubject: string;
  viewerIsOwner: boolean;
  /**
   * invariant: the unexpired share that admitted a non-owner; null for the
   * owner.
   */
  grant: {
    id: string;
    expiresAt: string | null;
    access: AgentGrantAccess;
    changes: AgentGrantChanges;
  } | null;
}

export interface AgentAccessGrantView {
  id: string;
  granteeSubject: string;
  granteeName: string | null;
  granteeEmail: string | null;

  access: AgentGrantAccess;
  /**
   * invariant: only means something for a person who can ask: what their asking
   * may change.
   */
  changes: AgentGrantChanges;
  expiresAt: string | null;
  expired: boolean;
  createdAt: string;
}

export interface SharedAgentListing {
  agent: StoredAgent;
  ownerSubject: string;
  ownerName: string | null;
  ownerEmail: string | null;
  access: AgentGrantAccess;
  expiresAt: string | null;
}

const grantIso = (value: Date | null): string | null => (value ? value.toISOString() : null);

/**
 * security: nobody is null, which callers surface as 404, never 403, matching
 * the structural-ownership rule everywhere else.
 */
export async function resolveAgentUse(
  viewerSubject: string,
  agentId: string
): Promise<AgentAccess | null> {
  const owned = await getAgent(viewerSubject, agentId);
  if (owned) {
    return { agent: owned, ownerSubject: viewerSubject, viewerIsOwner: true, grant: null };
  }
  if (!isUuid(agentId)) return null;
  const found = await getAgentWithOwner(agentId);
  if (!found) return null;
  if (isOrganizationBot(found.ownerSubject)) {
    return organizationBotAccess(viewerSubject, found.agent);
  }
  const grant = await getDataStore().agents.findActiveGrant(agentId, viewerSubject);
  if (!grant) return null;
  return {
    agent: found.agent,
    ownerSubject: found.ownerSubject,
    viewerIsOwner: false,
    grant: {
      id: grant.id,
      expiresAt: grantIso(grant.expiresAt),
      access: grant.access,
      changes: grant.changes,
    },
  };
}

/**
 * invariant: what stands for a share when the admins opened the organization's
 * bot to a person.
 */
const AUDIENCE_GRANT = {
  id: 'audience',
  expiresAt: null,
  access: 'ask',
  changes: 'allow',
} as const;

async function organizationBotAccess(
  viewerSubject: string,
  agent: StoredAgent
): Promise<AgentAccess | null> {
  if (await isOrganizationAdmin(viewerSubject)) {
    return { agent, ownerSubject: ORGANIZATION_BOT_SUBJECT, viewerIsOwner: true, grant: null };
  }
  const audience = await getDataStore().agents.findAudience(ORGANIZATION_BOT_SUBJECT, agent.id);
  if (!audience || !isOpenTo(audience, await askerOf(viewerSubject))) return null;
  return {
    agent: asAskerSees(agent),
    ownerSubject: ORGANIZATION_BOT_SUBJECT,
    viewerIsOwner: false,
    grant: AUDIENCE_GRANT,
  };
}

/** security: groups that cannot be read are none: the closed direction. */
async function askerOf(subject: string): Promise<BotAsker> {
  const groups = await idpGroupsFor(subject);
  return { subject, groups: groups.ok ? groups.val : [] };
}

/**
 * invariant: every one for an admin, to manage; for anybody else the ones open
 * to them, to ask.
 */
export async function listOrganizationBots(viewerSubject: string): Promise<SharedAgentListing[]> {
  const store = getDataStore().agents;
  const admin = await isOrganizationAdmin(viewerSubject);
  const records = admin
    ? await store.list(ORGANIZATION_BOT_SUBJECT)
    : await store.listOpenTo(ORGANIZATION_BOT_SUBJECT, await askerOf(viewerSubject));
  return records.map(toStored).map((agent) => ({
    agent: admin ? agent : asAskerSees(agent),
    ownerSubject: ORGANIZATION_BOT_SUBJECT,
    ownerName: ORGANIZATION_OWNER_NAME,
    ownerEmail: null,
    access: admin ? 'manage' : 'ask',
    expiresAt: null,
  }));
}

/**
 * invariant: admits the owner or a person who can manage it; a person who can
 * only ask it is nobody here.
 */
export async function resolveAgentAccess(
  viewerSubject: string,
  agentId: string
): Promise<AgentAccess | null> {
  const use = await resolveAgentUse(viewerSubject, agentId);
  return use && (use.viewerIsOwner || use.grant?.access === 'manage') ? use : null;
}

/**
 * why: for routes that already hold the bot's row and only need the yes/no
 * (starting a task by hand, running one again). Everything else wants
 * resolveAgentAccess.
 */
export async function hasActiveGrant(agentId: string, viewerSubject: string): Promise<boolean> {
  if (!isUuid(agentId)) return false;
  const grant = await getDataStore().agents.findActiveGrant(agentId, viewerSubject);
  return grant?.access === 'manage';
}

/**
 * invariant: the row is one per person, so sharing again rewrites its kind, its
 * rule and its expiry.
 */
export async function grantAgentAccess(
  ownerSubject: string,
  agentId: string,
  input: {
    granteeSubject: string;
    expiresAt: Date | null;
    access: AgentGrantAccess;
    changes: AgentGrantChanges;
  }
): Promise<'OK' | 'NOT_FOUND' | 'SELF'> {
  if (input.granteeSubject === ownerSubject) return 'SELF';
  const owned = await getAgent(ownerSubject, agentId);
  if (!owned) return 'NOT_FOUND';
  await getDataStore().agents.upsertGrant({
    id: randomUUID(),
    agentId,
    ownerSubject,
    granteeSubject: input.granteeSubject,
    expiresAt: input.expiresAt,
    access: input.access,
    changes: input.changes,
  });
  return 'OK';
}

/** invariant: expired rows included. */
export async function listAgentAccessGrants(
  ownerSubject: string,
  agentId: string
): Promise<AgentAccessGrantView[] | null> {
  const owned = await getAgent(ownerSubject, agentId);
  if (!owned) return null;
  const rows = await getDataStore().agents.listGrants(agentId);
  const now = Date.now();
  return rows.map((row) => ({
    id: row.id,
    granteeSubject: row.granteeSubject,
    granteeName: row.granteeName,
    granteeEmail: row.granteeEmail,
    access: row.access,
    changes: row.changes,
    expiresAt: grantIso(row.expiresAt),
    expired: row.expiresAt !== null && row.expiresAt.getTime() <= now,
    createdAt: row.createdAt.toISOString(),
  }));
}

/** why: returns the row for the audit label. */
export async function revokeAgentAccessGrant(
  ownerSubject: string,
  agentId: string,
  grantId: string
): Promise<{ granteeSubject: string } | null> {
  if (!isUuid(grantId) || !isUuid(agentId)) return null;
  return getDataStore().agents.revokeGrant(ownerSubject, agentId, grantId);
}

export async function countActiveAgentGrants(agentId: string): Promise<number> {
  if (!isUuid(agentId)) return 0;
  return getDataStore().agents.countActiveGrants(agentId);
}

/**
 * security: a person who can only ask a bot gets its name, its job and whether
 * it is on. How it is set up (instructions, rules, tools, what it watches, who
 * it works with) is its owner's and is left out.
 */
function asAskerSees(agent: StoredAgent): StoredAgent {
  return {
    ...agent,
    instructions: '',
    reviewNotes: null,
    tools: [],
    llmModelId: null,
    guardrails: null,
    allowedActions: [],
    connectorInstances: [],
    teammates: [],
    triggers: [],
  };
}

/**
 * invariant: people's shares first, in either way, and after them the
 * organization's: every one for an admin, to manage, and for anybody else the
 * ones open to them, to ask. Only unexpired shares appear; a lapsed one drops
 * out of the viewer's list. `access` says which kind: a caller that shows or
 * changes what only a manager may keeps to listAgentsManagedBy.
 */
export async function listAgentsSharedWith(granteeSubject: string): Promise<SharedAgentListing[]> {
  const rows = await getDataStore().agents.listSharedWith(granteeSubject);
  const listings: SharedAgentListing[] = [];
  for (const row of rows) {
    const found = await getAgentWithOwner(row.agentId);
    if (!found) continue;
    listings.push({
      agent: row.access === 'manage' ? found.agent : asAskerSees(found.agent),
      ownerSubject: row.ownerSubject,
      ownerName: row.ownerName,
      ownerEmail: row.ownerEmail,
      access: row.access,
      expiresAt: grantIso(row.expiresAt),
    });
  }
  return [...listings, ...(await listOrganizationBots(granteeSubject))];
}

export async function listAgentsManagedBy(granteeSubject: string): Promise<SharedAgentListing[]> {
  return (await listAgentsSharedWith(granteeSubject)).filter(
    (listing) => listing.access === 'manage'
  );
}
