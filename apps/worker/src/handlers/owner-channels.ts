/**
 * why: nothing here throws. A notification retrying through the queue would
 * re-mail the owner every backoff, and the page the alert points at shows the
 * same news regardless. Notification is reach, never the record.
 *
 * invariant: each channel is independently wanted (the caller has already
 * consulted Preferences), and a channel the person never connected is skipped
 * silently.
 *
 * vendor: WebEx cannot deliver a 1:1 message to your own address, so without
 * the org's bot the note goes to the owner's own solo space
 * (sendNoteToPerson). A bot's message arrives unread (handlers/webex-bot.ts).
 */

import { getDataStore } from '@renkei/db';
import { graphRequest } from '@renkei/connector-microsoft';
import { WebexClient, sendNoteToPerson } from '@renkei/connector-webex';
import { resolveMicrosoftAccess } from './microsoft-access';
import { resolveWebexUserAccessBySubject } from './webex-linked-user';
import { webexBotClient } from './webex-bot';
import { logger } from '../logger';
import { whoIs } from '../log-actor';

export interface OwnerChannelMessage {
  ownerSubject: string;
  /** invariant: already resolved against Preferences. */
  email: boolean;
  webex: boolean;

  heading: string;
  /** invariant: plain text; the WebEx note gets it verbatim under the heading. */
  body: string;

  log: { component: string } & Record<string, unknown>;
}

export async function deliverToOwnerChannels(message: OwnerChannelMessage): Promise<void> {
  if (!message.email && !message.webex) return;
  const { ownerSubject } = message;

  const about = { ...message.log, ...(await whoIs(ownerSubject)), heading: message.heading };

  if (message.email) {
    try {
      const store = getDataStore();
      const identity = await store.identities.get(ownerSubject);
      if (identity?.email) {
        const [grant] = await store.providerGrants.listForSubject(ownerSubject, {
          provider: 'microsoft',
        });
        if (grant) {
          const access = await resolveMicrosoftAccess(grant.accountId);
          const sent = await graphRequest(access.auth, '/me/sendMail', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: {
                subject: message.heading,
                body: { contentType: 'Text', content: message.body },
                toRecipients: [{ emailAddress: { address: identity.email } }],
              },
              saveToSentItems: false,
            }),
          });
          if (!sent.ok) {
            logger.warn(
              '{actor} was not emailed "{heading}": their Outlook refused the send; the page still shows it',
              about
            );
          }
        }
      }
      // why: no recorded email means nowhere to deliver; the page still shows
      // it.
    } catch (error) {
      logger.warn(
        '{actor} was not emailed "{heading}"; the send errored and the page still shows it: {error}',
        {
          ...about,
          error: error instanceof Error ? error.message : String(error),
        }
      );
    }
  }

  if (message.webex) {
    try {
      const access = await resolveWebexUserAccessBySubject(ownerSubject);
      if (access) {
        const sent = await sendNoteToPerson({
          bot: await webexBotClient(),
          user: new WebexClient(access.auth),
          personEmail: access.personEmail,
          markdown: `**${message.heading}**\n\n${message.body}`,
        });
        if (!sent.ok) {
          logger.warn(
            '{actor} was not sent the WebEx note "{heading}": WebEx refused the send; the page still shows it',
            about
          );
        }
      }
    } catch (error) {
      logger.warn(
        '{actor} was not sent the WebEx note "{heading}"; the send errored and the page still shows it: {error}',
        {
          ...about,
          error: error instanceof Error ? error.message : String(error),
        }
      );
    }
  }
}
