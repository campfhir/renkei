/**
 * why: goes in the app (and by push, where a device is subscribed) to
 * everyone the removal touched, and no preference turns it off: it reports a
 * change someone else made to what they chose.
 *
 * invariant: a note that cannot be written never fails the removal it
 * describes.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, type LlmModelUse } from '@renkei/db';
import { loadKeyring } from '@renkei/crypto';
import { sendPush } from '@renkei/notifications';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

export const MODEL_REMOVED_KIND = 'model_removed';

export interface ModelRemovedUse extends LlmModelUse {
  preference: boolean;

  codePreference: boolean;
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** example: "a", "a and b", "a, b and c". */
function listOf(parts: string[]): string {
  return parts.length <= 1
    ? parts.join('')
    : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

export function modelRemovedHeadline(input: {
  label: string;
  /** invariant: null stands for the organization's default. */
  replacementLabel: string | null;
  preference: boolean;
  codePreference: boolean;
  spaces: number;
  chats: number;
  agents: number;
}): string {
  const touched = [
    input.preference ? 'your preferred chat model' : null,
    input.codePreference ? 'your preferred code space model' : null,
    input.spaces > 0 ? count(input.spaces, 'space') : null,
    input.chats > 0 ? count(input.chats, 'chat') : null,
    input.agents > 0 ? count(input.agents, 'bot') : null,
  ].filter((part) => part !== null);
  const now = input.replacementLabel
    ? `"${input.replacementLabel}"`
    : "The organization's default model";
  return `An administrator removed the model "${input.label}". ${now} replaced it for ${listOf(touched)}.`;
}

export function modelRemovedUses(
  uses: readonly LlmModelUse[],
  preferring: readonly string[],
  preferringForCode: readonly string[]
): ModelRemovedUse[] {
  const people = new Map<string, ModelRemovedUse>(
    uses.map((use) => [use.subject, { ...use, preference: false, codePreference: false }])
  );
  const person = (subject: string): ModelRemovedUse =>
    people.get(subject) ?? {
      subject,
      spaces: 0,
      chats: 0,
      agents: 0,
      preference: false,
      codePreference: false,
    };
  for (const subject of preferring) {
    people.set(subject, { ...person(subject), preference: true });
  }
  for (const subject of preferringForCode) {
    people.set(subject, { ...person(subject), codePreference: true });
  }
  return [...people.values()].sort((a, b) =>
    a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0
  );
}

/** invariant: resolves once the notes are written. */
export async function notifyModelRemoved(input: {
  actorSubject: string;
  label: string;
  replacementLabel: string | null;
  people: ModelRemovedUse[];
}): Promise<void> {
  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  await Promise.all(
    input.people.map(async (person) => {
      const headline = modelRemovedHeadline({ ...input, ...person });
      const id = randomUUID();
      try {
        await getDataStore().notifications.insert({
          id,
          subject: person.subject,
          kind: MODEL_REMOVED_KIND,
          category: null,
          connector: null,
          tool: null,
          entity: null,
          headline,
          refUrl: null,
          agentId: null,
          agentName: null,
          runId: null,
          meta: null,
        });
      } catch (error) {
        const reader = await whoIs(person.subject);
        logger.warn(
          '{actor} removed the LLM model "{label}", but the note telling {reader} their model changed could not be written; they were not notified: {error}',
          {
            component: 'agents/model-removed-notification',
            ...(await whoIs(input.actorSubject)),
            label: input.label,
            reader: reader.actor,
            readerSubject: reader.subject,
            readerEmail: reader.email,
            error: error instanceof Error ? error.message : String(error),
          }
        );
        return;
      }
      if (keyResult.ok) {
        void sendPush(
          person.subject,
          keyResult.val,
          {
            title: 'Your model changed',
            body: headline,
            tag: id,
            refUrl: null,
            notificationId: id,
          },
          {
            log: (message, meta) =>
              logger.warn(message, { component: 'agents/model-removed-notification', ...meta }),
          }
        );
      }
    })
  );
}
