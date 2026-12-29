/**
 * A report as an administrator reads it, and as text to paste into
 * wherever such things are tracked. Pure: the names come in with the rows.
 */

import type { ReportRecord } from '@renkei/db';
import {
  issueDetailsOf,
  ratingDetailsOf,
  type ActivityLine,
  type IssueDetails,
  type RatingDetails,
} from './shape';

export interface ReportView {
  id: string;
  kind: 'issue' | 'rating';
  rating: 'up' | 'down' | null;
  comment: string | null;
  page: string | null;
  chatId: string | null;
  turnKey: string | null;
  model: string | null;
  /** Who sent it, as a person reads them: "Ada Lovelace (ada@example.com)". */
  reporter: string;
  reporterSubject: string;
  createdAt: string;
  browser: string | null;
  activity: ActivityLine[] | null;
  tools: string[];
  prompt: string | null;
  reply: string | null;
}

export function reportView(record: ReportRecord, reporter: string): ReportView {
  const issue: IssueDetails = record.kind === 'issue' ? issueDetailsOf(record.details) : {};
  const rating: RatingDetails = record.kind === 'rating' ? ratingDetailsOf(record.details) : {};
  return {
    id: record.id,
    kind: record.kind,
    rating: record.rating,
    comment: record.comment,
    page: record.page,
    chatId: record.chatId,
    turnKey: record.turnKey,
    model: record.model,
    reporter,
    reporterSubject: record.subject,
    createdAt: record.createdAt.toISOString(),
    browser: issue.browser ?? null,
    activity: issue.activity ?? null,
    tools: rating.tools ?? [],
    prompt: rating.prompt ?? null,
    reply: rating.reply ?? null,
  };
}

/** What a row is called in a list: "Problem", "Thumbs down", "Thumbs up". */
export function reportLabel(report: Pick<ReportView, 'kind' | 'rating'>): string {
  if (report.kind === 'issue') return 'Problem';
  return report.rating === 'up' ? 'Thumbs up' : 'Thumbs down';
}

/** The first line of what was written, for a list; empty when nothing was. */
export function reportSummary(report: Pick<ReportView, 'comment'>, max = 120): string {
  const line = (report.comment ?? '').split('\n')[0].trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function quoted(text: string): string {
  return text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

/** The report as markdown for a ticket: everything the administrator sees, nothing else. */
export function reportMarkdown(report: ReportView): string {
  const lines = [
    `# ${reportLabel(report)} from ${report.reporter}`,
    '',
    `- Sent: ${report.createdAt}`,
    ...(report.page ? [`- Page: ${report.page}`] : []),
    ...(report.chatId ? [`- Chat: ${report.chatId}`] : []),
    ...(report.turnKey ? [`- Reply: ${report.turnKey}`] : []),
    ...(report.model ? [`- Model: ${report.model}`] : []),
    ...(report.tools.length > 0 ? [`- Tools: ${report.tools.join(', ')}`] : []),
    ...(report.browser ? [`- Browser: ${report.browser}`] : []),
    `- Report: ${report.id}`,
  ];
  if (report.comment) lines.push('', '## What they wrote', '', quoted(report.comment));
  if (report.prompt) lines.push('', '## Their question', '', quoted(report.prompt));
  if (report.reply) lines.push('', '## The reply', '', quoted(report.reply));
  if (report.activity) {
    lines.push('', '## Their recent activity', '');
    if (report.activity.length === 0) lines.push('No warnings or errors in the half hour before.');
    for (const line of report.activity) {
      const where = line.component ? ` (${line.component})` : '';
      lines.push(`- [${line.level}] ${line.at} ${line.message}${where}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
