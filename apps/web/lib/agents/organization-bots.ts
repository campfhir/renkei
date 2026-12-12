/**
 * Who is an admin to the organization's bots, and who such a bot is open to.
 *
 * A bot the organization owns (@renkei/agents' organization-bot.ts) has
 * `org:bots` where its owner's subject would be. Any admin may set one
 * up, change it and remove it, and the admins say who may ask it: people
 * by name, and groups the identity provider puts people in.
 *
 * An admin, here, is a person who holds the organization's key
 * (lib/keys/organization-key.ts): it is wrapped for an admin at their
 * sign-in and taken from a person who is one no longer at theirs. That
 * is the same list as who can open what the bot keeps, so nobody is
 * shown a bot whose tasks they could not read, and it can be asked for a
 * subject alone, with no session to hand (a chat's tools, a bot's own).
 * The key service not answering is nobody being an admin for that
 * request: the closed direction.
 */

import { ORGANIZATION_BOT_SUBJECT } from '@renkei/agents';
import { getDataStore } from '@renkei/db';
import { delegateClient } from '@renkei/delegate-client';
import { isRecord } from '@renkei/guards';
import { whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';

/** What the organization's bots show where a person's would show their owner's name. */
export const ORGANIZATION_OWNER_NAME = 'The organization';

export async function isOrganizationAdmin(subject: string): Promise<boolean> {
  const key = await delegateClient().organizationKeyStatus();
  if (!key.ok) {
    logger.warn(
      'the key service did not say who holds the organization key when {actor} asked for one of the organization’s bots, so they were treated as no admin and shown none to manage: {error}',
      {
        component: 'agents/organization-bots',
        ...(await whoIs(subject)),
        error: key.err.message ?? key.err.type,
      }
    );
    return false;
  }
  return key.val.holders.includes(subject);
}

/** Who one of the organization's bots is open to; nobody for a bot that is not the organization's. */
export async function audienceOf(
  agentId: string
): Promise<{ subjects: string[]; groups: string[] } | null> {
  return getDataStore().agents.findAudience(ORGANIZATION_BOT_SUBJECT, agentId);
}

/** The most people and groups one bot may name: a list an admin reads, not a directory. */
export const MAX_AUDIENCE = 200;

/** A list of names from a request body: strings, trimmed, non-empty, each once. Null when it is no list. */
function namesOf(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const names: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') return null;
    const name = entry.trim();
    if (name.length > 0 && !names.includes(name)) names.push(name);
  }
  return names;
}

/** An audience as a request sends it, or why it is refused. */
export function parseAudience(
  body: unknown
): { subjects: string[]; groups: string[] } | { error: string } {
  if (!isRecord(body)) return { error: 'Send who the bot is open to.' };
  const subjects = namesOf(body.subjects ?? []);
  const groups = namesOf(body.groups ?? []);
  if (!subjects || !groups) return { error: 'People and groups are lists of names.' };
  if (subjects.length + groups.length > MAX_AUDIENCE) {
    return { error: `A bot can be opened to at most ${MAX_AUDIENCE} people and groups.` };
  }
  if (subjects.some((subject) => subject.startsWith('org:'))) {
    return { error: 'Only people can be named.' };
  }
  return { subjects, groups };
}
