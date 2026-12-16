/**
 * why: a token is minted per unit of work and revoked at the end, with a TTL a
 * little past the work's own timeout as the backstop. The person's renkei roles
 * ride along (migration 091) so a role-gated tool answers as it would for their
 * browser.
 *
 * security: only the SHA-256 digest is stored, the exact digest the web app
 * verifies (@renkei/crypto). Application 'widget' is minted only by the chat's
 * widget-card confirm path (apps/web/lib/chat/widget-tools.ts) for the one
 * `*_confirm` tool a card's button names. The gateway registers app-only tools
 * (`_meta.ui.visibility: ['app']`) for this class alone, so the provenance of a
 * confirm call is the token's class, not a description guard a client may
 * ignore.
 *
 * why: oauth_access_tokens.client_id has an FK to oauth_clients, so each tenant
 * gets one synthetic client row. Its secret hash is a random digest nobody
 * holds the preimage of: the row satisfies the FK and names the token's
 * provenance, and never authenticates anything.
 */

import { getDataStore } from '@renkei/db';
import { generateSecret, sha256Hex } from '@renkei/crypto';

export type RunTokenApplication = 'agent' | 'widget';

function runnerClientId(): string {
  return 'agent-runner';
}

export async function ensureAgentRunnerClient(): Promise<string> {
  const clientId = runnerClientId();
  await getDataStore().runTokens.ensureClient({
    clientId,
    clientName: 'Renkei bot runner',
    // security: a hash with no known preimage, so this client never
    // authenticates.
    secretHash: sha256Hex(generateSecret(32)),
  });
  return clientId;
}

export async function mintRunToken(params: {
  subject: string;
  /**
   * invariant: null when the work is the person's rather than an agent's: a
   * chat turn, or drafting from prose. There is usually no agent yet, and even
   * when revising one the draft is the author's own work.
   */
  agentId: string | null;
  ttlSeconds: number;
  /** invariant: omitted means none (the behavior before migration 091). */
  roles?: string[];
  /**
   * security: the only tools this token may see or call (migration 096). An
   * agent run passes every tool its steps name. Omitted means unrestricted, the
   * surface a chat turn or a draft has always had.
   */
  tools?: readonly string[];
  /**
   * security: 'widget' is a preview card's confirm button and the only class
   * the gateway registers app-only confirm tools for. A 'widget' token must
   * also name its one tool in `tools`. The default, 'agent', is a run or a chat
   * turn.
   */
  application?: RunTokenApplication;
  /**
   * invariant: the sandbox scratch space the token's sandbox tools stage in and
   * read from (migration 169): `chat:<id>` for a chat turn, `space:<id>` for a
   * code space's. Omitted means the person's own scratch space.
   */
  sandboxScope?: string;
  /**
   * security: the only servers and orgs the token may reach, by connector key
   * (`mirth:<id>`, `salesforce:<org>`; migration 215). Omitted means every one
   * the person can reach.
   */
  connectorInstances?: readonly string[];
  /**
   * security: who the task is for, when a person other than `subject` (the
   * bot's owner) started it (migration 232). The gateway then offers an
   * organization's connector account only if that person may use it too, so
   * sharing a bot is no way around an account's list. Omitted means the owner's
   * own task, a schedule or an event.
   */
  askedBy?: string | null;
}): Promise<string> {
  const clientId = await ensureAgentRunnerClient();
  const token = generateSecret(32);
  await getDataStore().runTokens.insert({
    tokenHash: sha256Hex(token),
    clientId,
    subject: params.subject,
    application: params.application ?? 'agent',
    // security: the subject says whose authority the run borrows; agent_id says
    // who is borrowing it (migration 040), so tools can stamp agent provenance
    // without weakening the owner-scoped gates.
    agentId: params.agentId,
    scope: null,
    ...(params.roles ? { roles: params.roles } : {}),
    toolNames: params.tools ? [...new Set(params.tools)].sort() : null,
    sandboxScope: params.sandboxScope ?? null,
    connectorInstances: params.connectorInstances
      ? [...new Set(params.connectorInstances)].sort()
      : null,
    askedBy: params.askedBy ?? null,
    expiresAt: new Date(Date.now() + params.ttlSeconds * 1000),
  });
  return token;
}

/** why: best effort, since the TTL already bounds a missed revocation. */
export async function revokeRunToken(token: string): Promise<void> {
  try {
    await getDataStore().runTokens.delete(sha256Hex(token));
  } catch {
    // why: the row expires on its own.
  }
}
