/**
 * report_list and report_get: what people reported to the administrators
 * and how they rated chat replies (Organization › Reports), read-only, so
 * a chat can carry one into a ticket or sum up a week of thumbs down.
 *
 * For administrators only. The tools are not registered for anyone else,
 * and each call checks the role again: a report holds what a person chose
 * to tell the administrators, and nobody else.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { ROLE_OPERATOR } from '@/lib/access';
import { getReportView, listReportViews } from '@/lib/reports/read';
import { reportLabel, reportMarkdown, reportSummary } from '@/lib/reports/view';
import type { MCPToolContext } from '../common';

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 25;

function textResult(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}

function errText(text: string) {
  return { content: [{ type: 'text' as const, text }], isError: true as const };
}

const NOT_ADMIN = 'Reports are for administrators of this organization.';

function isOperator(context: MCPToolContext): boolean {
  return (context.roles ?? []).includes(ROLE_OPERATOR);
}

export function registerReportTools(server: McpServer, context: MCPToolContext): void {
  if (!isOperator(context)) return;

  server.registerTool(
    'report_list',
    {
      title: 'Reports · Read — List reported problems and reply ratings',
      description:
        'List what people in this organization reported to its administrators, newest first: ' +
        'problems they reported, and thumbs up or down on chat replies with any comment. ' +
        'Administrators only. Each line gives the report id; read one whole with report_get.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        kind: z
          .enum(['issue', 'rating'])
          .optional()
          .describe('Only reported problems ("issue") or only reply ratings ("rating")'),
        rating: z
          .enum(['up', 'down'])
          .optional()
          .describe('Of the ratings, only thumbs up or only thumbs down'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_LIMIT)
          .optional()
          .describe(`Max reports (default ${DEFAULT_LIMIT}, max ${MAX_LIMIT})`),
      }),
    },
    async (args: Record<string, unknown>) => {
      if (!isOperator(context)) return errText(NOT_ADMIN);
      const rating = args.rating === 'up' || args.rating === 'down' ? args.rating : null;
      const kind = rating
        ? 'rating'
        : args.kind === 'issue' || args.kind === 'rating'
          ? args.kind
          : undefined;
      const limit =
        typeof args.limit === 'number'
          ? Math.min(Math.max(Math.trunc(args.limit), 1), MAX_LIMIT)
          : DEFAULT_LIMIT;
      try {
        // A rating filter narrows after the read, so read the most there can be.
        const all = await listReportViews({ kind, limit: rating ? undefined : limit });
        const reports = (rating ? all.filter((report) => report.rating === rating) : all).slice(
          0,
          limit
        );
        if (reports.length === 0) return textResult('No reports match.');
        const lines = reports.map((report) => {
          const summary = reportSummary(report);
          return (
            `- ${report.createdAt} ${reportLabel(report)} from ${report.reporter}` +
            `${summary ? `: ${summary}` : ''} (id ${report.id})`
          );
        });
        return textResult(
          `${reports.length} report${reports.length === 1 ? '' : 's'}, newest first:\n${lines.join('\n')}`
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        return errText(`Failed to read reports: ${message || 'unknown error'}`);
      }
    }
  );

  server.registerTool(
    'report_get',
    {
      title: 'Reports · Read — Read one report',
      description:
        'Read one report whole, as markdown ready for a ticket: what the person wrote, the ' +
        'page or the chat reply it is about, the model and tools of a rated reply, and ' +
        'whatever they chose to attach (their recent activity, or the reply and their ' +
        'question). Administrators only.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        id: z.string().uuid().describe('The report id, from report_list'),
      }),
    },
    async (args: Record<string, unknown>) => {
      if (!isOperator(context)) return errText(NOT_ADMIN);
      if (typeof args.id !== 'string') return errText('Give the report id.');
      try {
        const report = await getReportView(args.id);
        if (!report) return errText('No such report; it may have been removed.');
        return textResult(reportMarkdown(report));
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        return errText(`Failed to read the report: ${message || 'unknown error'}`);
      }
    }
  );
}
