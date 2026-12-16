/**
 * invariant: everything here is deterministic data. No stage of this pipeline
 * calls a model.
 */

export type EmailCategory = 'human' | 'system_notification' | 'marketing';

/** invariant: connector-agnostic, already extracted from whatever the source API returned. */
export interface RawEmail {
  subject: string;
  fromName: string;
  fromAddress: string;
  /**
   * vendor: the actual authenticated sender (RFC 5322 `Sender`; Graph's
   * `sender`), when the connector can distinguish it from `fromAddress`. It
   * catches an automated notification relayed "on behalf of" a person:
   * SharePoint/OneDrive sharing mail is the common case, where `from` shows the
   * sharing colleague and `sender` is a Microsoft system account.
   *
   * invariant: equal to `fromAddress` for ordinary person-sent mail.
   */
  senderAddress?: string;
  /**
   * invariant: when present, another common system-relay tell: a no-reply address that
   * differs from `fromAddress`.
   */
  replyToAddress?: string;
  /**
   * vendor: the Message-ID header (Graph's `internetMessageId`) is the strongest
   * available signal for templated system mail that impersonates a real person
   * in `from`, `sender` and `reply-to` alike. SharePoint/OneDrive "shared with
   * you" notifications show the sharing colleague everywhere in the visible
   * headers (Reply-To included), but their Message-ID always carries a fixed
   * system tag (`...@odspnotify`) no human-composed message ever has.
   */
  messageId?: string;
  /** invariant: an ISO-ish timestamp string, displayed verbatim and never parsed. */
  receivedAt: string;
  body: { content: string; contentType: 'html' | 'text' };
}

export type ClassifierMatchType =
  | 'domain'
  | 'sender_email'
  | 'sender_email_contains'
  | 'subject_contains'
  | 'sender_domain'
  | 'reply_to_domain'
  | 'message_id_contains';

/**
 * security: content-free sender policy, safe for an org-admin to manage
 * directly: matching a rule never requires looking at message content.
 */
export interface ClassifierRule {
  id: string;
  category: EmailCategory;
  matchType: ClassifierMatchType;
  matchValue: string;
  /** invariant: names the extraction-template family for 'system_notification' rules. */
  senderKey: string | null;
  priority: number;
  enabled: boolean;
}

export interface Classification {
  category: EmailCategory;
  matchedRuleId: string | null;
  senderKey: string | null;
}

/**
 * invariant: fixed wrapper text must appear, in order, for the template to
 * match; a variable span's value is captured between the literals on either
 * side of it.
 */
export type TemplateSegment =
  { type: 'literal'; text: string } | { type: 'field'; name: string; pattern?: string };

/**
 * security: contains no message content. `segments` is boilerplate text plus
 * field names, never a captured value, so it's safe to store and list
 * anywhere, including the admin surface.
 */
export interface ExtractionTemplate {
  id: string;
  senderKey: string;
  version: number;
  status: 'active' | 'superseded';
  segments: TemplateSegment[];
  matchThreshold: number;
}

export interface TemplateMatch {
  fields: Record<string, string>;
  /** invariant: the fraction of literal segments found, in order; 1.0 is a perfect match. */
  score: number;
}

/**
 * why: 'raw' (bypass cleaning entirely) deliberately does not exist here.
 * Automatic classification is the trusted default, and manual intervention
 * exists only to correct it when it's wrong: 'reclassify' re-runs the message
 * through the normal pipeline for the corrected category, it never skips
 * cleaning.
 */
export type MessageOverrideAction = 'exclude' | 'reclassify';

export interface MessageOverride {
  action: MessageOverrideAction;
  /** invariant: only meaningful for 'reclassify'. */
  category?: EmailCategory;
  senderKey?: string;
}

interface SanitizeResultBase {
  category: EmailCategory;
  matchedRuleId: string | null;
  senderKey: string | null;
  /**
   * invariant: true when this message needs its owner's attention (no template, or a drifted
   * one).
   */
  needsReview: boolean;
}

export type SanitizeResult =
  | (SanitizeResultBase & {
      action: 'index';
      content: string;
      templateId: string | null;
      templateVersion: number | null;
      matchScore: number | null;
    })
  | (SanitizeResultBase & {
      action: 'excluded';
      reason: 'marketing' | 'duplicate' | 'override';
    });
