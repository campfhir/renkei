/**
 * The mail the app sends through the message service (client.ts): the
 * code that proves an address, and an invite's link. Each is one of the
 * app's delivery interfaces, so what carries them can still be swapped.
 *
 * What a person typed (a name, a project's name) goes in `data`, never
 * into the template: the service fills `{{name}}` escaped.
 */

import type { EmailCodeDelivery } from '@/lib/email-verification';
import type { InviteDelivery } from '@/lib/invites/delivery';
import { logger } from '@/lib/logger';
import type { MessageService } from './client';

const component = 'message-service';
const day = (at: Date): string =>
  at.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

const CODE_TEMPLATE = [
  '<p>Hi {{name}},</p>',
  '<p>Your Renkei verification code is:</p>',
  '<p style="font-size:24px;letter-spacing:4px"><strong>{{code}}</strong></p>',
  '<p>It is good for {{minutes}} minutes. If you did not ask for it, ignore this message.</p>',
].join('\n');

export function emailCodesBy(service: MessageService): EmailCodeDelivery {
  return {
    name: 'message-service',
    async deliver(code) {
      const minutes = Math.max(1, Math.round((code.expiresAt.getTime() - Date.now()) / 60_000));
      const sent = await service.sendEmail({
        to: code.email,
        subject: 'Your Renkei verification code',
        template: CODE_TEMPLATE,
        data: { name: code.name, code: code.code, minutes: String(minutes) },
        sensitive: true,
      });
      if (sent.ok) return true;
      logger.warn(
        'a verification code for {address} was not accepted by the message service: {reason}; nothing was sent',
        { component, address: code.email, reason: sent.reason }
      );
      return false;
    },
  };
}

const INVITE_TEMPLATE = [
  '<p>{{invitedBy}} invited you to the project <strong>{{projectName}}</strong> on Renkei, as {{roleLabel}}.</p>',
  '<p><a href="{{link}}">Open the invite</a></p>',
  '<p>The link works once, until {{expires}}. It is yours alone: do not pass it on.</p>',
].join('\n');

export function invitesBy(service: MessageService): InviteDelivery {
  return {
    name: 'message-service',
    async deliver(invite) {
      const sent = await service.sendEmail({
        to: invite.email,
        subject: '{{{invitedBy}}} invited you to {{{projectName}}}',
        template: INVITE_TEMPLATE,
        data: {
          invitedBy: invite.invitedBy,
          projectName: invite.projectName,
          roleLabel: invite.roleLabel.toLowerCase(),
          link: invite.link,
          expires: day(invite.expiresAt),
        },
        sensitive: true,
      });
      if (sent.ok) return { delivered: true };
      logger.warn(
        'the invite for {address} onto the project "{project}" was not accepted by the message service: {reason}; nothing was sent, and the inviter was shown the link to pass on',
        { component, address: invite.email, project: invite.projectName, reason: sent.reason }
      );
      return { delivered: false, reason: sent.reason };
    },
  };
}

const TEST_TEMPLATE = [
  '<p>Hi {{name}},</p>',
  '<p>This is a test from Renkei, sent by {{sentBy}}. Mail from Renkei reaches you.</p>',
].join('\n');

/** One message to show an administrator that mail gets through; says why when it does not. */
export function sendTestEmail(
  service: MessageService,
  to: string,
  sentBy: string
): ReturnType<MessageService['sendEmail']> {
  return service.sendEmail({
    to,
    subject: 'A test message from Renkei',
    template: TEST_TEMPLATE,
    data: { name: to, sentBy },
  });
}
