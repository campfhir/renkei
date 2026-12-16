/**
 * invariant: rules are evaluated in ascending `priority` and the first enabled
 * match wins. A message that matches nothing is `human`, the fail-safe
 * default, so an unrecognized sender is never dropped or mishandled, only
 * cleaned generically.
 *
 * why: `sender_email_contains` is the workhorse for automated senders. The
 * local part (`no-reply@`, `notifications@`) carries the signal far more
 * reliably than the domain: `github.com` sends `noreply@` notifications and
 * person-to-person mail alike, so a `domain` rule would misfile both.
 *
 * vendor: `sender_domain` and `reply_to_domain` exist for notifications relayed
 * "on behalf of" a person. Graph's `sender` (RFC 5322 Sender) differs from
 * `from` when SharePoint/OneDrive sends a sharing notification that displays
 * the sharing colleague but is sent by a Microsoft system account, sometimes
 * with a mismatched Reply-To. Matching against `from` can never catch this:
 * the visible From address is a real colleague's.
 *
 * invariant: both fall back to `from`'s own domain when the connector reports
 * no distinct value, so they never fire on mail with no relay involved.
 *
 * vendor: `message_id_contains` is the last resort. Real SharePoint/OneDrive
 * "shared with you" mail has been observed with Reply-To set back to the
 * sharing colleague's own address (Exchange's "send on behalf of"), so every
 * visible header looks human. The Message-ID carries a fixed system tag
 * (`...@odspnotify`) no human-composed message would have.
 */

import type { ClassifierRule, Classification } from './types';

function domainOf(address: string): string {
  const at = address.lastIndexOf('@');
  return at === -1 ? '' : address.slice(at + 1).toLowerCase();
}

export interface ClassifiableEmail {
  fromAddress: string;
  subject: string;
  /**
   * invariant: the actual authenticated sender, when the connector can tell it apart from
   * `fromAddress`.
   */
  senderAddress?: string;

  replyToAddress?: string;

  messageId?: string;
}

export function classify(
  rules: readonly ClassifierRule[],
  email: ClassifiableEmail
): Classification {
  const fromAddress = email.fromAddress.trim().toLowerCase();
  const domain = domainOf(fromAddress);
  const senderDomain = email.senderAddress ? domainOf(email.senderAddress.trim()) : domain;
  const replyToDomain = email.replyToAddress ? domainOf(email.replyToAddress.trim()) : domain;
  const messageId = (email.messageId ?? '').toLowerCase();
  const subject = email.subject.toLowerCase();

  const ordered = rules.filter((rule) => rule.enabled).sort((a, b) => a.priority - b.priority);

  for (const rule of ordered) {
    const value = rule.matchValue.trim().toLowerCase();
    if (!value) continue;
    const matches =
      rule.matchType === 'domain'
        ? domain === value
        : rule.matchType === 'sender_email'
          ? fromAddress === value
          : rule.matchType === 'sender_email_contains'
            ? fromAddress.includes(value)
            : rule.matchType === 'sender_domain'
              ? senderDomain === value
              : rule.matchType === 'reply_to_domain'
                ? replyToDomain === value
                : rule.matchType === 'message_id_contains'
                  ? messageId.includes(value)
                  : subject.includes(value);
    if (matches) {
      return { category: rule.category, matchedRuleId: rule.id, senderKey: rule.senderKey };
    }
  }

  return { category: 'human', matchedRuleId: null, senderKey: null };
}
