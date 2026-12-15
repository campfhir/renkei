/**
 * Inbox rules (Graph's messageRules on the inbox): what a rule may say, the
 * body sent to Graph, and a rule read back as a line a person can follow.
 *
 * A rule acts on mail as it ARRIVES, on Exchange's side, so a bot that sets
 * one up no longer has to read that mail. It does nothing to mail already
 * in the mailbox: the tools say so and point at outlook_start_bulk_mail_job.
 *
 * What a rule may DO here is on purpose a short list: file, mark read,
 * categorise, set importance, stop later rules. Forwarding, redirecting
 * and deleting are left out. A forwarding rule keeps sending mail away long
 * after the bot that made it is gone, and is how a taken-over mailbox
 * usually hides; a delete does what archive does, without a way back. A
 * rule the person made in Outlook with one of those keeps it: an update
 * here carries over every part of a rule it cannot set (see mergeRulePart),
 * and the listing names a forward so it is never out of sight.
 */

import { z } from 'zod';
import { isRecord } from '@renkei/guards';

const words = (what: string) =>
  z.array(z.string().min(1)).describe(`${what} (any one of them matches)`).optional();

const predicatesSchema = z.object({
  senderContains: words(
    'Text in the sender’s address or name — a domain such as "example.com" catches everyone ' +
      'who writes from it'
  ),
  fromAddresses: z
    .array(z.string().min(1))
    .describe('Exact sender addresses (any one of them matches)')
    .optional(),
  subjectContains: words('Words or phrases in the subject'),
  bodyContains: words('Words or phrases in the body'),
  bodyOrSubjectContains: words('Words or phrases in the subject or the body'),
  sentToMe: z.boolean().describe('Only mail with the person on the To line').optional(),
  sentOnlyToMe: z.boolean().describe('Only mail sent to the person and nobody else').optional(),
  hasAttachments: z.boolean().describe('Only mail with attachments').optional(),
  importance: z.enum(['low', 'normal', 'high']).describe('Only mail of this importance').optional(),
});

export const ruleConditionsSchema = predicatesSchema.describe(
  'When the rule applies: every condition given must hold'
);

export const ruleExceptionsSchema = predicatesSchema.describe(
  'When it does not apply even though the conditions hold: any exception given that holds ' +
    'stops it'
);

export const ruleActionsSchema = z
  .object({
    moveToFolder: z
      .string()
      .min(1)
      .describe(
        'File the mail in this folder: a folder id from outlook_list_mail_folders or a ' +
          'well-known name (archive, inbox, junkemail, …)'
      )
      .optional(),
    markAsRead: z.boolean().describe('Mark the mail read').optional(),
    assignCategories: z
      .array(z.string().min(1))
      .describe('Category names to put on the mail (see outlook_list_categories)')
      .optional(),
    markImportance: z.enum(['low', 'normal', 'high']).describe('Set its importance').optional(),
    stopProcessingRules: z
      .boolean()
      .describe('Run no later rule on mail this rule caught')
      .optional(),
  })
  .describe('What the rule does. Forwarding, redirecting and deleting are not offered.');

/** The condition fields this module sets; any other a rule carries is Outlook's own. */
const PREDICATE_KEYS = Object.keys(predicatesSchema.shape);
/** The action fields this module sets. */
const ACTION_KEYS = Object.keys(ruleActionsSchema.shape);

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim())
    : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * One set of conditions or exceptions as Graph takes it, from what a call
 * gave. Only the fields above are read: anything else a call sends (a
 * forwardTo smuggled into conditions) goes nowhere.
 */
export function predicatesBody(input: unknown): Record<string, unknown> {
  const given = isRecord(input) ? input : {};
  const body: Record<string, unknown> = {};
  for (const key of [
    'senderContains',
    'subjectContains',
    'bodyContains',
    'bodyOrSubjectContains',
  ] as const) {
    const list = strings(given[key]);
    if (list.length > 0) body[key] = list;
  }
  const addresses = strings(given.fromAddresses);
  if (addresses.length > 0) {
    body.fromAddresses = addresses.map((address) => ({
      emailAddress: { address: address.trim() },
    }));
  }
  for (const key of ['sentToMe', 'sentOnlyToMe', 'hasAttachments'] as const) {
    if (typeof given[key] === 'boolean') body[key] = given[key];
  }
  if (['low', 'normal', 'high'].includes(text(given.importance))) {
    body.importance = text(given.importance);
  }
  return body;
}

/**
 * The actions as Graph takes them. `folderId` is the folder moveToFolder
 * named, already resolved to an id: Graph files by id only.
 */
export function actionsBody(input: unknown, folderId: string | null): Record<string, unknown> {
  const given = isRecord(input) ? input : {};
  const body: Record<string, unknown> = {};
  if (folderId) body.moveToFolder = folderId;
  if (typeof given.markAsRead === 'boolean') body.markAsRead = given.markAsRead;
  const categories = strings(given.assignCategories);
  if (categories.length > 0) body.assignCategories = categories;
  if (['low', 'normal', 'high'].includes(text(given.markImportance))) {
    body.markImportance = text(given.markImportance);
  }
  if (typeof given.stopProcessingRules === 'boolean') {
    body.stopProcessingRules = given.stopProcessingRules;
  }
  return body;
}

/** Whether a set of actions does anything at all. */
export function doesSomething(actions: Record<string, unknown>): boolean {
  return Object.entries(actions).some(
    ([key, value]) => key !== 'stopProcessingRules' && value !== false
  );
}

/**
 * A part of a rule as an update sends it. Graph replaces a rule's
 * conditions, exceptions or actions whole, so a PATCH of what the call gave
 * would drop every field this module does not set: a forward the person
 * made in Outlook, a size range, a header test. Those are carried over from
 * the rule as it stands; the fields this module does set take what the
 * call gave, and are cleared where it gave nothing.
 */
export function mergeRulePart(
  existing: unknown,
  given: Record<string, unknown>,
  part: 'predicates' | 'actions'
): Record<string, unknown> {
  const ours = new Set(part === 'actions' ? ACTION_KEYS : PREDICATE_KEYS);
  const kept: Record<string, unknown> = {};
  if (isRecord(existing)) {
    for (const [key, value] of Object.entries(existing)) {
      if (ours.has(key) || key.startsWith('@odata')) continue;
      if (value === null || value === false) continue;
      if (Array.isArray(value) && value.length === 0) continue;
      kept[key] = value;
    }
  }
  return { ...kept, ...given };
}

function quoted(list: unknown): string {
  return strings(list)
    .map((entry) => `"${entry}"`)
    .join(' or ');
}

function addressList(value: unknown): string {
  if (!Array.isArray(value)) return '';
  return value
    .map((entry) => {
      const emailAddress =
        isRecord(entry) && isRecord(entry.emailAddress) ? entry.emailAddress : {};
      return text(emailAddress.address) || text(emailAddress.name);
    })
    .filter(Boolean)
    .join(', ');
}

/** A rule's conditions or exceptions, one phrase each; fields only Outlook sets are counted. */
export function describePredicates(value: unknown): string[] {
  const given = isRecord(value) ? value : {};
  const phrases: string[] = [];
  if (strings(given.senderContains).length) {
    phrases.push(`sender contains ${quoted(given.senderContains)}`);
  }
  if (addressList(given.fromAddresses)) phrases.push(`from ${addressList(given.fromAddresses)}`);
  if (strings(given.subjectContains).length) {
    phrases.push(`subject contains ${quoted(given.subjectContains)}`);
  }
  if (strings(given.bodyContains).length) {
    phrases.push(`body contains ${quoted(given.bodyContains)}`);
  }
  if (strings(given.bodyOrSubjectContains).length) {
    phrases.push(`subject or body contains ${quoted(given.bodyOrSubjectContains)}`);
  }
  if (given.sentOnlyToMe === true) phrases.push('sent only to me');
  else if (given.sentToMe === true) phrases.push('sent to me');
  if (given.hasAttachments === true) phrases.push('has attachments');
  if (text(given.importance)) phrases.push(`${text(given.importance)} importance`);
  const others = Object.entries(given).filter(
    ([key, entry]) =>
      !PREDICATE_KEYS.includes(key) &&
      !key.startsWith('@odata') &&
      entry !== null &&
      entry !== false &&
      !(Array.isArray(entry) && entry.length === 0)
  ).length;
  if (others > 0) {
    phrases.push(`${others} other condition${others === 1 ? '' : 's'} set in Outlook`);
  }
  return phrases;
}

/**
 * A rule's actions, one phrase each. Forwarding, redirecting and deleting
 * are named even though these tools never set them: a person reading
 * their rules should see where their mail goes.
 */
export function describeActions(value: unknown, folderName: (id: string) => string): string[] {
  const given = isRecord(value) ? value : {};
  const phrases: string[] = [];
  if (text(given.moveToFolder)) phrases.push(`move to ${folderName(text(given.moveToFolder))}`);
  if (text(given.copyToFolder)) phrases.push(`copy to ${folderName(text(given.copyToFolder))}`);
  if (given.markAsRead === true) phrases.push('mark read');
  if (strings(given.assignCategories).length) {
    phrases.push(`categorise ${quoted(given.assignCategories)}`);
  }
  if (text(given.markImportance)) phrases.push(`set ${text(given.markImportance)} importance`);
  if (addressList(given.forwardTo)) phrases.push(`FORWARD to ${addressList(given.forwardTo)}`);
  if (addressList(given.forwardAsAttachmentTo)) {
    phrases.push(`FORWARD as attachment to ${addressList(given.forwardAsAttachmentTo)}`);
  }
  if (addressList(given.redirectTo)) phrases.push(`REDIRECT to ${addressList(given.redirectTo)}`);
  if (given.delete === true) phrases.push('delete');
  if (given.permanentDelete === true) phrases.push('delete permanently');
  if (given.stopProcessingRules === true) phrases.push('stop processing more rules');
  return phrases;
}

/** Whether a rule sends mail away or deletes it — set in Outlook, not here. */
export function hasOutlookOnlyActions(value: unknown): boolean {
  const given = isRecord(value) ? value : {};
  return Boolean(
    addressList(given.forwardTo) ||
    addressList(given.forwardAsAttachmentTo) ||
    addressList(given.redirectTo) ||
    given.delete === true ||
    given.permanentDelete === true
  );
}

/** One rule as the listing shows it. */
export function describeRule(
  rule: Record<string, unknown>,
  folderName: (id: string) => string
): string {
  const when = describePredicates(rule.conditions);
  const except = describePredicates(rule.exceptions);
  const then = describeActions(rule.actions, folderName);
  const flags = [
    rule.isEnabled === false ? 'off' : 'on',
    ...(rule.hasError === true ? ['in error — Outlook could not run it'] : []),
    ...(rule.isReadOnly === true ? ['read-only — can only be changed where it was made'] : []),
  ];
  const sequence = typeof rule.sequence === 'number' ? `${rule.sequence}. ` : '';
  return (
    `${sequence}"${text(rule.displayName) || '(no name)'}" — ${flags.join(', ')}\n` +
    `    when: ${when.length ? when.join('; ') : 'every message'}\n` +
    (except.length ? `    except: ${except.join('; ')}\n` : '') +
    `    then: ${then.length ? then.join(', ') : 'nothing'}\n` +
    `    id: ${text(rule.id) || 'unknown'}`
  );
}
