/**
 * invariant: no argument value ever reads "[object Object]".
 *
 * why: no state. The feed is server-rendered, so these are pure functions
 * the component (cards.tsx) draws from.
 */

import {
  friendlyToolName,
  parseFormNodes,
  parseStoredActions,
  type FormNode,
} from '@renkei/agents';
import { isRecord, isString } from '@renkei/guards';
import { jiraIssueFieldRows } from '@/lib/mcp-tools/jira/fields';

export interface FieldRow {
  label: string;
  value: string;
}

export interface ProposedAction {
  tool: string;
  /** example: "Create issue", "Send mail". */
  label: string;
  reason: string;
  call: ProposedCallView;
}

export type ProposedCallView =
  | {
      kind: 'issue';
      /** example: "CIO · Project", or the issue key on an update; '' when neither. */
      subtitle: string;
      summary: string;
      description: string;
      rows: FieldRow[];
    }
  | { kind: 'email'; rows: FieldRow[]; subject: string; body: string }
  | { kind: 'fields'; rows: FieldRow[] };

const ISSUE_ARG_TOOLS = new Set([
  'jira_create_issue',
  'jira_create_issue_confirm',
  'jira_update_issue',
  'jira_update_issue_confirm',
  'jsm_create_request',
  'jsm_create_request_confirm',
]);

const EMAIL_ARG_TOOLS = new Set([
  'outlook_send_mail',
  'outlook_send_mail_confirm',
  'outlook_reply_message',
  'outlook_reply_confirm',
  'outlook_reply_all_message',
  'outlook_reply_all_confirm',
  'outlook_forward_message',
  'outlook_forward_confirm',
]);

const text = (value: unknown): string => (isString(value) ? value : '');

const addresses = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter(isString) : [];

/**
 * why: `String()` on an object gives "[object Object]", so anything
 * structured goes out as JSON.
 */
export function formatArgValue(value: unknown): string {
  return value === null || typeof value !== 'object' ? String(value) : JSON.stringify(value);
}

/** invariant: the call as written; no live Jira fetch. */
function issueCall(args: Record<string, unknown>): ProposedCallView {
  const subtitle =
    [text(args.projectKey), text(args.issueType)].filter(Boolean).join(' · ') ||
    text(args.issueKey);
  return {
    kind: 'issue',
    subtitle,
    summary: text(args.summary),
    description: text(args.description),
    rows: jiraIssueFieldRows(args),
  };
}

/**
 * why: reply, reply-all and forward fill their primary recipients
 * server-side from the message replied to, so `additionalTo` stands in for
 * `to` when that is all the call carries.
 */
function emailCall(args: Record<string, unknown>): ProposedCallView {
  const to = addresses(args.to);
  const additionalTo = addresses(args.additionalTo);
  const cc = addresses(args.cc);
  const bcc = addresses(args.bcc);
  const rows: FieldRow[] = [];
  if (to.length > 0) rows.push({ label: 'To', value: to.join(', ') });
  else if (additionalTo.length > 0) {
    rows.push({ label: 'Also to', value: `(auto-populated) ${additionalTo.join(', ')}` });
  }
  if (cc.length > 0) rows.push({ label: 'Cc', value: cc.join(', ') });
  if (bcc.length > 0) rows.push({ label: 'Bcc', value: bcc.join(', ') });
  return {
    kind: 'email',
    rows,
    subject: text(args.subject),
    body: isString(args.body) ? args.body : text(args.comment),
  };
}

export function proposedCallView(tool: string, args: Record<string, unknown>): ProposedCallView {
  if (ISSUE_ARG_TOOLS.has(tool)) return issueCall(args);
  if (EMAIL_ARG_TOOLS.has(tool)) return emailCall(args);
  return {
    kind: 'fields',
    rows: Object.entries(args).map(([label, value]) => ({ label, value: formatArgValue(value) })),
  };
}

/** invariant: in the order accepting would run them. */
export function proposedActions(suggestedAction: unknown): ProposedAction[] {
  const record = isRecord(suggestedAction) ? suggestedAction : {};
  return parseStoredActions(record.actions).map((action) => ({
    tool: action.tool,
    label: friendlyToolName(action.tool, null),
    reason: action.reason,
    call: proposedCallView(action.tool, action.args),
  }));
}

export function questionFormFrom(suggestedAction: unknown): FormNode[] {
  return isRecord(suggestedAction) ? parseFormNodes(suggestedAction.form) : [];
}

export function pauseOutcomeWording(
  kind: 'approval' | 'question',
  status: string,
  result: unknown
): string {
  const record = isRecord(result) ? result : {};
  const ended = record.reason === 'run-ended' || record.reason === 'agent-disabled';
  const comment = isString(record.comment) ? record.comment : '';
  if (kind === 'question') {
    if (status === 'answered') return 'You answered — the task continued.';
    return ended
      ? 'The task ended before anyone answered.'
      : 'Nobody answered in time — the task treated it as unanswered.';
  }
  if (status === 'approved') {
    return comment
      ? `You accepted: ${comment}`
      : 'You accepted — the actions were carried out and the task continued.';
  }
  if (status === 'declined') return comment ? `You declined: ${comment}` : 'You declined.';
  return ended
    ? 'The task ended before anyone decided.'
    : 'Nobody decided in time — none of the actions were made.';
}

export type ExecutionResultView =
  { kind: 'failed'; message: string } | { kind: 'created'; issueKey: string; url: string } | null;

export function executionResultView(result: unknown, failed: boolean): ExecutionResultView {
  if (!isRecord(result)) return null;
  if (failed) {
    return {
      kind: 'failed',
      message: result.error == null ? 'unknown error' : formatArgValue(result.error),
    };
  }
  if (isString(result.url) && isString(result.issueKey)) {
    return { kind: 'created', issueKey: result.issueKey, url: result.url };
  }
  return null;
}

export function relatedExcerpts(evidence: unknown): string[] {
  if (!isRecord(evidence) || !Array.isArray(evidence.related)) return [];
  return evidence.related.flatMap((entry: unknown) =>
    isRecord(entry) ? [entry.excerpt == null ? '' : formatArgValue(entry.excerpt)] : []
  );
}
