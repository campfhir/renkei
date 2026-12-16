/**
 * why: a chat's watch on a pull request lasts a week from the last thing that
 * arrived for it (PR_WATCH_WINDOW_MS). Ending the ones past that, on the
 * turn-recovery sweep of every web process (lib/chat/turn-recovery.ts), means
 * nothing is watched for ever: above all a pull request on a repository that
 * never delivers anything, such as a Bitbucket repository with no webhook to
 * Renkei.
 *
 * invariant: before ending one the pull request is read once, with the
 * subscriber's own grant. Merged or closed: the watch is over and nothing is
 * said. Still open, or unreadable: the watch ends and the chat is told in a
 * note (no turn is opened) that nothing arrived in a week, and on Bitbucket
 * where to look.
 *
 * invariant: ending is the claim: two processes sweeping at once end a watch
 * once, and only the one that did posts the note.
 */

import { getDataStore, type ExpiredPrSubscriptionRecord } from '@renkei/db';
import { ATLASSIAN_BITBUCKET } from '@renkei/provider-grants';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { chatCipherById } from '@/lib/chat/chat-keys';
import { insertMessageWhenIdle } from '@/lib/chat/messages';
import { readPrSnapshot } from './pr-snapshot';

const COMPONENT = 'code/pr-expiry';
/** invariant: the rest wait for the next pass. */
const PASS_LIMIT = 50;

export function expiryNoteText(watch: {
  provider: string;
  repoFullName: string;
  prNumber: number;
}): string {
  return (
    `Stopped watching pull request #${watch.prNumber} (${watch.repoFullName}): nothing arrived ` +
    'for it in a week.' +
    (watch.provider === ATLASSIAN_BITBUCKET
      ? ' If its pipeline did run, the workspace has no webhook to Renkei sending build status: ' +
        'an operator registers it under Code spaces → Targets.'
      : '') +
    ' Ask here to watch it again.'
  );
}

/** invariant: false when the pull request is open or could not be read. */
async function isOver(watch: ExpiredPrSubscriptionRecord): Promise<boolean> {
  try {
    const read = await readPrSnapshot(
      {
        provider: watch.provider,
        repoFullName: watch.repoFullName,
        subject: watch.subscriberSubject,
        origin: '',
      },
      watch.prNumber
    );
    return read.ok && read.pr.state !== 'open';
  } catch {
    return false;
  }
}

async function tellChat(watch: ExpiredPrSubscriptionRecord, chatId: string): Promise<boolean> {
  const noted = await insertMessageWhenIdle({
    chatId,
    turnId: null,
    role: 'user',
    kind: 'note',
    status: 'complete',
    blocks: [{ type: 'text', text: expiryNoteText(watch) }],
    cipher: await chatCipherById(chatId),
  });
  return noted.ok;
}

/** invariant: answers how many watches were ended. */
export async function endExpiredPrWatches(now: Date = new Date()): Promise<number> {
  const expired = await getDataStore().codeSpaces.listExpiredPrSubscriptions(now, PASS_LIMIT);
  let ended = 0;
  for (const watch of expired) {
    const over = await isOver(watch);
    const claimed = await getDataStore().codeSpaces.endPrSubscription(
      watch.id,
      over ? 'resolved' : 'expired'
    );
    if (!claimed) continue;
    ended += 1;
    const about = {
      component: COMPONENT,
      ...(await whoIs(watch.subscriberSubject)),
      chatId: watch.chatId,
      pr: watch.prNumber,
      repo: watch.repoFullName,
    };
    if (over) {
      logger.info(
        "{actor}'s watch of pull request #{pr} on {repo} ended: the pull request is merged or closed",
        about
      );
      continue;
    }
    const told = watch.chatId ? await tellChat(watch, watch.chatId).catch(() => false) : false;
    if (told || !watch.chatId) {
      logger.info(
        "{actor}'s watch of pull request #{pr} on {repo} ended: nothing arrived for it in a week",
        about
      );
    } else {
      logger.warn(
        "{actor}'s watch of pull request #{pr} on {repo} ended after a week with nothing arriving, but the note saying so could not be put in the chat; nobody was told",
        about
      );
    }
  }
  return ended;
}
