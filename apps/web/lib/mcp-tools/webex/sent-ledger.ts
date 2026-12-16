/**
 * why: Renkei posts as the USER: an agent replying in a space, a note to self
 * and a confirmed send all carry the user's own token. Those posts come back
 * through that same user's all-spaces webhook indistinguishable from something
 * they typed, and reacting to them makes an agent answer itself until the daily
 * run cap notices.
 *
 * why: the old guard was "skip anything the watcher authored", which stopped
 * the loop by also discarding every message the person genuinely wrote, content
 * their own agents and knowledge index have every reason to see. This ledger
 * makes the guard exact: WebEx's own message id, recorded here, matched at
 * ingest.
 *
 * why: the message is already sent by the time this runs, so there is nothing
 * to roll back and refusing the tool call would be a lie about what happened. A
 * failed write is logged at WARN, not debug, and the send still reports
 * success: that one message will look user-authored to the ingest, so an agent
 * watching that space may react to it once.
 */

import { actorFields, describeAccountActor, getDataStore } from '@renkei/db';
import { logger } from '@/lib/logger';

/**
 * invariant: never throws. The caller has already sent the message, and the
 * ledger is a loop guard, not a correctness requirement of the send itself.
 */
export async function recordSentWebexMessage(
  messageId: string,
  accountId: string | null
): Promise<void> {
  if (!messageId) {
    // why: no id in the response means nothing to match on later, so the loop
    // guard cannot cover this message. That is worth a warning.
    logger.warn(
      "WebEx returned no message id for {actor}'s send, so the message cannot be excluded from ingest",
      {
        component: 'mcp/webex-sent-ledger',
        ...actorFields(await describeAccountActor(accountId)),
        accountId,
      }
    );
    return;
  }
  try {
    // invariant: a retried send of the same id is the same fact (a no-op).
    await getDataStore().webexSentMessages.record(messageId, accountId);
  } catch (error) {
    logger.warn(
      'the WebEx message {actor} just sent could not be recorded in the sent ledger; ingest may echo it back: {error}',
      {
        component: 'mcp/webex-sent-ledger',
        ...actorFields(await describeAccountActor(accountId)),
        accountId,
        messageId,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
}
