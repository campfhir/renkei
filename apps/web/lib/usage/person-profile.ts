/**
 * why: someone can exist with no identity row, since a grant or an agent can
 * outlive its owner's last sign-in. So the lookup unions the sources and
 * answers null only when none of them knows the subject.
 *
 * why: their connectors are not here. Those are the Access page's table, where
 * an operator disconnects one.
 */

import { getDataStore } from '@renkei/db';

export interface PersonAgent {
  id: string;
  name: string;
  enabled: boolean;
  /** invariant: ISO timestamp of the newest run; null when it has never run. */
  lastRunAt: string | null;
}

export interface PersonProfile {
  subject: string;
  name: string;
  email: string | null;
  /**
   * invariant: ISO timestamp of the newest session touch; null when they never
   * signed in.
   */
  lastActiveAt: string | null;
  idpGroups: string[];
  agents: PersonAgent[];
}

/**
 * why: `agentsOf` is the agents area's own read (lib/agents/runs-view.ts's
 * listAgentsForOwner), handed in so this module reads only what it owns.
 */
export async function getPersonProfile(
  subject: string,
  agentsOf: (subject: string) => Promise<PersonAgent[]>
): Promise<PersonProfile | null> {
  const store = getDataStore();
  const [identity, grant, agents, lastActive] = await Promise.all([
    store.identities.get(subject),
    // why: a grant's display name is the fallback name for someone who never
    // signed in, and proof they exist at all.
    store.orgAccess.firstGrantOf(subject),
    agentsOf(subject),
    store.sessions.lastUsedOf(subject),
  ]);

  if (!identity && !grant && agents.length === 0) return null;

  return {
    subject,
    name: identity?.displayName || identity?.email || grant?.displayName || subject,
    email: identity?.email ?? null,
    lastActiveAt: lastActive ? lastActive.toISOString() : null,
    idpGroups: identity?.idpGroups ?? [],
    agents: agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      enabled: agent.enabled,
      lastRunAt: agent.lastRunAt,
    })),
  };
}
