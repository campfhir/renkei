/**
 * How an invite reaches the person it is for. The app makes the link;
 * what carries it — an email service, a chat message, nothing at all —
 * is whatever implements `InviteDelivery`, and the rest of the app does
 * not know which.
 *
 * Where the deployment has a message service (lib/message-service), it
 * mails the link. Where it has none, or the mail is not accepted, the
 * link is handed to whoever made the invite, to send themselves
 * (`copyLink`). To swap another in, implement the interface and call
 * `useInviteDelivery`.
 */

import { configuredMessageService } from '@/lib/message-service/client';
import { invitesBy } from '@/lib/message-service/mail';

export interface InviteToDeliver {
  /** Who it is for, as the inviter typed it. */
  email: string;
  /** The absolute link that opens the invite. Whoever holds it can accept: treat it as a secret. */
  link: string;
  projectName: string;
  /** The role on the project, as a person reads it ("Contributor"). */
  roleLabel: string;
  /** Who is asking, as a person reads them. */
  invitedBy: string;
  expiresAt: Date;
}

export type DeliveryResult =
  /** It is on its way; the inviter has nothing more to do. */
  | { delivered: true }
  /** Nothing was sent; the inviter passes the link on. `reason` says why, for the log. */
  | { delivered: false; reason: string };

export interface InviteDelivery {
  /** What a log line calls it. */
  readonly name: string;
  /** Never throws: a failure is `delivered: false`. */
  deliver(invite: InviteToDeliver): Promise<DeliveryResult>;
}

/** Sends nothing: the inviter copies the link. */
export const copyLink: InviteDelivery = {
  name: 'copy-link',
  deliver: () => Promise.resolve({ delivered: false, reason: 'no delivery is set up' }),
};

let current: InviteDelivery | null = null;

export async function inviteDelivery(): Promise<InviteDelivery> {
  if (current) return current;
  const service = await configuredMessageService();
  return service ? invitesBy(service) : copyLink;
}

/** Use this delivery in place of the deployment's own; null goes back to it. */
export function useInviteDelivery(delivery: InviteDelivery | null): void {
  current = delivery;
}
